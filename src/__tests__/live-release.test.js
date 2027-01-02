import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { LiveReadError } from "../lib/live-dma-reader.js";
import { readRelease } from "../lib/live-release.js";

const options = { environment: "dtf-test" };
const idFields = { bcc: "boundedContextId", adc: "aggregateDesignId", cmd: "commandApiId", qry: "queryApiId", mv: "materializedViewId" };
const uuid = (n) => `ab000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha = (text) => createHash("sha256").update(text).digest("hex");

function item(kind, index) {
  const ref = { kind, documentId: uuid(index), designId: uuid(index + 1000) };
  if (kind === "cmd" || kind === "qry") ref.apiVersion = "2.10.0";
  return {
    revision: index + 1, ref, modelEdition: "10.20",
    sourceFieldsHash: sha(`source-${index}`), contentHash: sha(`content-${index}`),
  };
}

function fixture(aggregates = 1) {
  const items = ["bcc", "cmd", "qry", "mv", ...Array(aggregates).fill("adc")].map(item);
  return { items, service: items[0].ref.documentId, project: 'Тест {"id": 2.5, "id": -1} \\ 🚲', format: 1, ...options };
}

// Independent canonicalization: a sorted property list, not the client's replacer.
function pin(release) {
  const keys = new Set();
  JSON.stringify(release, (key, value) => { keys.add(key); return value; });
  const releaseId = sha(JSON.stringify(release, [...keys].sort()));
  return { releaseId, release };
}

function details({ items, project }) {
  return items.map(({ ref, ...meta }) => ({
    ...meta, [idFields[ref.kind]]: ref.documentId, designId: ref.designId, name: "Fixture",
    status: "Published", sourceFields: { project }, ...(ref.apiVersion ? { apiVersion: ref.apiVersion } : {}),
  }));
}

async function refused(text, settings = options, reason = LiveReadError) {
  const exact = vi.fn();
  await expect(readRelease({ exact }, text, settings)).rejects.toThrow(reason);
  expect(exact).not.toHaveBeenCalled();
}

describe("pinned release: exact, atomic read", () => {
  it("preserves item order and independent designs, including multiple aggregates and a distinct BCC service ID", async () => {
    const release = fixture(2);
    release.items.reverse();
    const [a, b, mv, qry, cmd, bcc] = details(release);
    bcc.id = bcc.boundedContextId;
    mv.project = release.project;
    mv.apiVersion = "not part of this reference";
    const docs = { bcc: [bcc], adc: [a, b], cmd: [cmd], qry: [qry], mv: [mv] };
    const exact = vi.fn((kind, ref) => docs[kind].find((doc) => doc[idFields[kind]] === ref.id));
    const { signal } = new globalThis.AbortController();
    const input = pin(release);
    const result = await readRelease({ exact }, JSON.stringify(input, null, 2), { ...options, signal, selectedDesignId: bcc.designId });
    expect(result).toEqual({ releaseId: input.releaseId, docs });
    expect(exact.mock.calls).toStrictEqual(release.items.map(({ ref: { kind, documentId, ...rest } }) => [
      kind, { id: documentId, ...rest, project: release.project }, { signal },
    ]));
  });

  it("opens directly with only the BCC id alias and accepts the exact UTF-8 byte and item limits", async () => {
    const release = fixture(96);
    release.items[0].revision = Number.MAX_SAFE_INTEGER;
    const rows = details(release);
    rows[0].id = rows[0].boundedContextId;
    delete rows[0].boundedContextId;
    const raw = JSON.stringify(pin(release));
    const full = raw + " ".repeat(128 * 1024 - new globalThis.TextEncoder().encode(raw).length);
    const exact = vi.fn(() => rows.shift());
    const { docs } = await readRelease({ exact }, full, options);
    expect(docs.adc).toHaveLength(96);
    expect(exact).toHaveBeenCalledTimes(100);
    expect(full.length + 1).toBeLessThan(128 * 1024);
    await refused(full + " ", options, /128/);
  });
});

describe("pinned release: reject before the first read", () => {
  it("requires a test configuration and a matching selected context", async () => {
    const text = JSON.stringify(pin(fixture()));
    await refused(text, {});
    await refused(text, { environment: "production" });
    await refused(text, { ...options, selectedDesignId: uuid(42) }, /BCC/);
  });

  it("does not trust an edited revision, item order, project, or digest", async () => {
    const input = pin(fixture());
    input.release.items[0].revision++;
    await refused(JSON.stringify(input), options, /контрольная сумма/);
    input.release.items[0].revision--;
    input.release.items.reverse();
    await refused(JSON.stringify(input), options, /контрольная сумма/);
    input.release.items.reverse();
    input.release.project += " ";
    await refused(JSON.stringify(input), options, /контрольная сумма/);
    await refused(JSON.stringify({ ...input, releaseId: input.releaseId.toUpperCase() }));
  });

  it("rejects malformed, oversized, unwrapped or extended input without leaking it", async () => {
    const input = pin(fixture());
    for (const bad of [input, "{", "null", " ".repeat(131073), JSON.stringify(input.release), JSON.stringify({ ...input, url: "private" })]) {
      await refused(bad);
    }
  });

  it.each([
    ["releaseId", "releaseId"], ["project", "pro\\u006aect"], ["revision", "revision"], ["kind", "k\\u0069nd"],
  ])("rejects overwritten JSON keys in each scope: %s", async (key, alias) => {
    const text = JSON.stringify(pin(fixture()));
    await refused(text.replace(`"${key}":`, `"${alias}":null,"${key}":`), options, /повторяется/);
  });

  it("rejects fractional tokens even if JSON.parse rounds to the pinned integer", async () => {
    const text = JSON.stringify(pin(fixture()));
    await refused(text.replace('"revision":1,', '"revision":1.00000000000000001,'));
  });

  it.each([
    ["different environment", (r) => { r.environment = "production"; }],
    ["wrong service", (r) => { r.service = r.items[0].ref.designId; }],
    ["wrong format", (r) => { r.format = "1"; }],
    ["empty project", (r) => { r.project = " "; }],
    ["extra release field", (r) => { r.baseURL = "private"; }],
    ["extra item field", (r) => { r.items[4].extra = 1; }],
    ["extra ref field", (r) => { r.items[2].ref.extra = 1; }],
    ["missing query version", (r) => { delete r.items[2].ref.apiVersion; }],
    ["invalid command version", (r) => { r.items[1].ref.apiVersion = "2"; }],
    ["spurious aggregate version", (r) => { r.items[4].ref.apiVersion = "1.0.0"; }],
    ["unknown kind", (r) => { r.items[4].ref.kind = "__proto__"; }],
    ["uppercase design", (r) => { r.items[4].ref.designId = uuid(9).toUpperCase(); }],
    ["coerced UUID", (r) => { r.items[4].ref.documentId = [uuid(9)]; }],
    ["short digest", (r) => { r.items[4].contentHash = "a"; }],
    ["uppercase digest", (r) => { r.items[4].sourceFieldsHash = "A".repeat(64); }],
    ["edition", (r) => { r.items[4].modelEdition = "1.0.0"; }],
    ["negative revision", (r) => { r.items[4].revision = -1; }],
    ["fractional revision", (r) => { r.items[4].revision = 0.1; }],
    ["unsafe revision", (r) => { r.items[4].revision = Number.MAX_SAFE_INTEGER + 1; }],
    ["duplicate aggregate with a different design", (r) => { r.items.push(item("adc", 5)); r.items[5].ref.documentId = r.items[4].ref.documentId; }],
    ["101 documents", (r) => { r.items = fixture(97).items; }],
  ])("rejects even with recomputed hash: %s", async (_name, mutate) => {
    const release = fixture();
    mutate(release);
    await refused(JSON.stringify(pin(release)));
  });

  it.each(Object.keys(idFields))("requires %s and enforces singleton counts", async (kind) => {
    const release = fixture(2);
    release.items = release.items.filter((row) => row.ref.kind !== kind);
    await refused(JSON.stringify(pin(release)));
    if (kind !== "adc") await refused(JSON.stringify(pin({ ...fixture(), items: [...fixture().items, item(kind, 25)] })));
  });
});

describe("pinned release: verify each response", () => {
  it.each([
    [0, { id: uuid(12) }, /BCC/], [1, { commandApiId: uuid(22) }, /CMD/],
    [1, { apiVersion: "1.0.0" }, /CMD/], [2, { apiVersion: undefined }, /QRY/],
    [3, { designId: uuid(42) }, /MV/], [3, { status: "Draft" }, /MV/],
    [4, { aggregateDesignId: undefined, id: uuid(4) }, /Агрегат/],
    [4, { revision: 0 }, /Агрегат/], [4, { modelEdition: "1.0" }, /Агрегат/],
    [4, { contentHash: sha("new") }, /Агрегат/], [4, { sourceFieldsHash: sha("new") }, /Агрегат/],
    [4, { project: "other" }, /Агрегат/], [4, { sourceFields: { project: "other" } }, /Агрегат/],
    [4, { project: fixture().project, sourceFields: {} }, /Агрегат/],
  ])("fails the entire group on mismatch in detail %i: %j", async (index, invalid, label) => {
    const release = fixture();
    const rows = details(release);
    Object.assign(rows[index], invalid);
    const exact = vi.fn(() => rows.shift());
    await expect(readRelease({ exact }, JSON.stringify(pin(release)), options)).rejects.toThrow(label);
    expect(exact).toHaveBeenCalledTimes(index + 1);
  });

  it.each([401, 403, 404, 503])("preserves HTTP %i with a safe kind-specific error", async (status) => {
    const release = fixture();
    const rows = details(release);
    const exact = vi.fn((kind) => {
      if (kind === "adc") throw new LiveReadError("ADC: https://private.invalid secret designId", status);
      return rows.shift();
    });
    const error = await readRelease({ exact }, JSON.stringify(pin(release)), options).catch((e) => e);
    expect(error).toBeInstanceOf(LiveReadError);
    expect(error).toMatchObject({ status, message: expect.stringMatching(`Агрегат: .*HTTP ${status}`) });
    expect(error.message).not.toMatch(/ADC|private|secret|designId/);
  });

  it("does not start after cancellation before or during hash verification", async () => {
    const text = JSON.stringify(pin(fixture()));
    const controller = new globalThis.AbortController();
    const exact = vi.fn();
    const run = () => readRelease({ exact }, text, { ...options, signal: controller.signal });
    const pending = run();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    await expect(run()).rejects.toMatchObject({ name: "AbortError" });
    expect(exact).not.toHaveBeenCalled();
  });

  it("discards a late final detail even if the reader ignores cancellation", async () => {
    const release = fixture();
    const rows = details(release);
    const controller = new globalThis.AbortController();
    let finish;
    const last = new Promise((resolve) => { finish = resolve; });
    let started;
    const ready = new Promise((resolve) => { started = resolve; });
    const exact = vi.fn((kind) => {
      if (kind !== "adc") return rows.shift();
      started();
      return last;
    });
    const pending = readRelease({ exact }, JSON.stringify(pin(release)), { ...options, signal: controller.signal });
    await ready;
    controller.abort();
    finish(rows.shift());
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  });
});
