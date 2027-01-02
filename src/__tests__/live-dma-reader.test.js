import { describe, expect, it, vi } from "vitest";
import {
  collection, createLiveDmaReader, documentId, httpsOrigin, LiveReadError, matchesContext,
} from "../lib/live-dma-reader.js";

const apiOrigin = "https://registry.example.invalid";
const item = (n) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  designId: `d0000000-0000-4000-8000-00000000000${n}`,
  name: `Synthetic${n}`, project: "DTF", status: "Published",
});
const json = (body, status = 200) => new globalThis.Response(JSON.stringify(body), { status });
const ready = (request) => createLiveDmaReader({ apiOrigin, getAccessToken: () => "mock-user-token", request });
const bcc = { ...item(1), sourceFields: { project: "DTF" } };
const routes = {
  adc: ["aggregate-designs", "aggregateDesignId"], mv: ["materialized-views", "materializedViewId"],
  cmd: ["command-apis", "commandApiId"], qry: ["query-apis", "queryApiId"],
};
const card = (kind, n, fields) => ({
  [routes[kind][1]]: item(n).id, designId: item(n).designId, project: "DTF", status: "Draft",
  ...(kind === "adc" ? { aggregateKey: `key-${n}`, name: `Aggregate${n}` } : { contextName: bcc.name }),
  ...(["cmd", "qry"].includes(kind) ? { apiVersion: "1.2.3" } : {}), ...fields,
});
const detail = (row, fields) => ({ ...row, sourceFields: { project: row.project, ...fields } });
const linked = (row) => detail(row, { producerServiceDesignId: bcc.designId });
const singlePage = (...items) => json({ page: 1, total: items.length, pageSize: 50, items });
const ref = (kind, row) => ({ id: row[routes[kind][1]], designId: row.designId, apiVersion: row.apiVersion });

describe("FE-029 live reader, without snapshot or demo", () => {
  it.each([undefined, "http://registry.example.invalid", "https://registry.example.invalid/other"])("does not request unconfigured or invalid origin %s", async (url) => {
    const request = vi.fn();
    await expect(createLiveDmaReader({ apiOrigin: url, request }).listBcc()).rejects.toThrow("HTTPS-адрес");
    expect(request).not.toHaveBeenCalled();
  });

  it("fails closed without owner login", async () => {
    const request = vi.fn();
    await expect(createLiveDmaReader({ apiOrigin, request }).listBcc()).rejects.toMatchObject({ status: 401 });
    expect(request).not.toHaveBeenCalled();
  });

  it("reads all pages and exact BCC with GET only", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(json({ page: 1, total: 2, items: [item(1)] }))
      .mockResolvedValueOnce(json({ page: 2, total: 2, items: [item(2)] }))
      .mockResolvedValueOnce(json(item(2)));
    const reader = ready(request);
    await expect(reader.listBcc({ q: "A+B" })).resolves.toEqual([item(1), item(2)]);
    await expect(reader.getBcc(item(2))).resolves.toEqual(item(2));
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      `${apiOrigin}/api/v1/bounded-contexts?page=1&pageSize=50&q=A%2BB`,
      `${apiOrigin}/api/v1/bounded-contexts?page=2&pageSize=50&q=A%2BB`,
      `${apiOrigin}/api/v1/bounded-contexts/${item(2).id}`,
    ]);
    for (const [, options] of request.mock.calls) expect(options).toMatchObject({
      method: "GET", redirect: "error", cache: "no-store", credentials: "omit", headers: { Authorization: "Bearer mock-user-token" },
    });
  });

  it.each([401, 403, 404, 502])("preserves HTTP %d instead of falling back", async (status) => {
    const request = vi.fn().mockResolvedValue(json({}, status));
    await expect(ready(request).listBcc()).rejects.toMatchObject({ status });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("rejects incomplete pagination and mismatched exact detail", async () => {
    const request = vi.fn().mockResolvedValueOnce(json({ page: 1, total: 1, items: [] })).mockResolvedValueOnce(json(item(2)));
    const reader = ready(request);
    await expect(reader.listBcc()).rejects.toThrow("все страницы");
    await expect(reader.getBcc(item(1))).rejects.toThrow("другой документ");
  });

  it("does not start a request after cancellation during authentication", async () => {
    const controller = new globalThis.AbortController();
    const request = vi.fn();
    const reader = createLiveDmaReader({ apiOrigin, request, getAccessToken: async () => { controller.abort(); return "obsolete"; } });
    await expect(reader.listBcc({ signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(request).not.toHaveBeenCalled();
  });
});

describe("exact registry identity", () => {
  it("accepts either BCC detail ID but never conflicting aliases", async () => {
    const { id, ...rest } = bcc;
    const raw = { ...rest, boundedContextId: id };
    const request = vi.fn().mockResolvedValueOnce(json(raw)).mockResolvedValueOnce(json({ ...raw, id: item(2).id }));
    expect(documentId("bcc", raw)).toBe(id);
    expect(documentId("bcc", { ...raw, id })).toBe(id);
    await expect(ready(request).exact("bcc", bcc)).resolves.toEqual(raw);
    await expect(ready(request).getBcc(bcc)).rejects.toThrow("неоднозначный");
    expect(() => documentId("bcc", { ...bcc, boundedContextId: null })).toThrow(LiveReadError);
  });

  it.each(Object.keys(routes))("uses public %s IDs and preserves raw details, including Draft", async (kind) => {
    const [path, key] = routes[kind];
    const row = card(kind, 2);
    const raw = detail(row);
    const request = vi.fn().mockResolvedValueOnce(json(raw))
      .mockResolvedValueOnce(json({ ...raw, [key]: item(3).id, id: row[key] }))
      .mockResolvedValueOnce(json({ ...raw, designId: bcc.designId }));
    const reader = ready(request);
    await expect(reader.exact(kind, ref(kind, row))).resolves.toEqual(raw);
    expect(documentId(kind, raw)).toBe(row[key]);
    expect(() => documentId(kind, { id: row[key] })).toThrow(LiveReadError);
    expect(request.mock.calls[0][0]).toBe(`${apiOrigin}/api/v1/${path}/${row[key]}`);
    await expect(reader.exact(kind, ref(kind, row))).rejects.toThrow("другой документ");
    await expect(reader.exact(kind, ref(kind, row))).rejects.toThrow("designId");
  });

  it("rejects unsafe origins, methods, IDs and kinds before authentication", async () => {
    expect(httpsOrigin(`${apiOrigin}/`)).toBe(apiOrigin);
    for (const url of ["https://user@registry.invalid", `${apiOrigin}/../`, `${apiOrigin}?a`, `${apiOrigin}#a`]) {
      expect(httpsOrigin(url)).toBeNull();
    }
    const request = vi.fn(), getAccessToken = vi.fn();
    const reader = createLiveDmaReader({ apiOrigin, getAccessToken, request });
    await expect(reader.exact("__proto__", bcc)).rejects.toThrow(LiveReadError);
    await expect(reader.exact("bcc", { ...bcc, id: [bcc.id] })).rejects.toThrow(LiveReadError);
    await expect(reader.listApis("adc")).rejects.toThrow(LiveReadError);
    await expect(reader.related("bcc", bcc)).rejects.toThrow(LiveReadError);
    await expect(reader.openapi("adc", bcc.id)).rejects.toThrow(LiveReadError);
    await expect(reader.openapi("cmd", "../draft")).rejects.toThrow(LiveReadError);
    expect(getAccessToken).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
  });

  it.each(["cmd", "qry", "mv"])("GETs document OpenAPI JSON for %s", async (kind) => {
    const spec = { openapi: "3.1.0", paths: {} };
    const request = vi.fn().mockResolvedValueOnce(json(spec)).mockResolvedValueOnce(json({ error: "wrong route" }));
    await expect(ready(request).openapi(kind, bcc.id)).resolves.toEqual(spec);
    expect(request).toHaveBeenCalledWith(`${apiOrigin}/api/v1/${routes[kind][0]}/${bcc.id}/openapi`,
      expect.objectContaining({ method: "GET", headers: expect.objectContaining({ Accept: "application/json" }) }));
    await expect(ready(request).openapi(kind, bcc.id)).rejects.toThrow("OpenAPI");
  });
});

describe("complete lists and explicit ownership", () => {
  it.each(["adc", "mv"])("resolves all %s documents, not just the first, by project and BCC designId", async (kind) => {
    const other = card(kind, 2, { project: "Other" });
    const wrongOwner = card(kind, 3, { designId: bcc.designId });
    const a = card(kind, 4), b = card(kind, 5);
    const request = vi.fn()
      .mockResolvedValueOnce(json({ page: 1, total: 4, pageSize: 2, items: [other, wrongOwner] }))
      .mockResolvedValueOnce(json({ page: 2, total: 4, pageSize: 2, items: [a, b] }))
      .mockResolvedValueOnce(json(detail(wrongOwner, { producerServiceDesignId: bcc.id })))
      .mockResolvedValueOnce(json(linked(a))).mockResolvedValueOnce(json(linked(b)));
    await expect(ready(request).related(kind, bcc)).resolves.toEqual([linked(a), linked(b)]);
    const root = apiOrigin + collection(kind);
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      `${root}?page=1&pageSize=50`, `${root}?page=2&pageSize=50`,
      ...[wrongOwner, a, b].map((row) => `${root}/${documentId(kind, row)}`),
    ]);
    for (const [, options] of request.mock.calls) expect(options.method).toBe("GET");
  });

  it.each(Object.keys(routes))("reports absent %s only after all pages rule it out", async (kind) => {
    const request = vi.fn().mockResolvedValueOnce(singlePage()).mockResolvedValueOnce(singlePage(card(kind, 2, { project: "Other" })));
    await expect(ready(request).related(kind, bcc)).resolves.toEqual([]);
    await expect(ready(request).related(kind, bcc)).resolves.toEqual([]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("distinguishes an unrelated owner from an unverifiable link or project", async () => {
    const row = card("mv", 2);
    const read = (body) => ready(vi.fn().mockResolvedValueOnce(singlePage(row)).mockResolvedValueOnce(json(body))).related("mv", bcc);
    await expect(read(detail(row, { producerServiceDesignId: item(3).designId }))).resolves.toEqual([]);
    await expect(read(detail(row))).rejects.toThrow("producerServiceDesignId");
    await expect(read(detail(row, { project: "Other" }))).rejects.toThrow("проект");
    await expect(read(linked({ ...row, project: "Other" }))).rejects.toThrow("проект");
    await expect(read({ ...row, sourceFields: null })).rejects.toThrow("проект");
    await expect(ready(vi.fn()).related("mv", { ...bcc, project: "Other" })).rejects.toThrow("проект");
  });

  it("keeps verified matches and flags partial evidence when other rows have no owner", async () => {
    const good = card("adc", 2), unknown = card("adc", 3, { project: null });
    const request = vi.fn().mockResolvedValueOnce(singlePage(unknown, good))
      .mockResolvedValueOnce(json({ ...unknown, project: undefined, sourceFields: null }))
      .mockResolvedValueOnce(json(linked(good)));
    const onIncomplete = vi.fn();
    await expect(ready(request).related("adc", bcc, { onIncomplete })).resolves.toEqual([linked(good)]);
    expect(onIncomplete).toHaveBeenCalledOnce();
  });

  it("treats a nullable list project and absent annotation as consistent, not a match", async () => {
    const row = card("qry", 3, { project: null });
    const { project, ...bare } = row;
    const request = vi.fn().mockResolvedValueOnce(json(bare)).mockResolvedValueOnce(json(detail(row, { project: "DTF" })));
    const identity = { ...ref("qry", row), project };
    await expect(ready(request).exact("qry", identity)).resolves.toEqual(bare);
    await expect(ready(request).exact("qry", identity)).rejects.toThrow("проект");
  });

  it.each(["cmd", "qry"])("lists %s versions independently; never infers a BCC from annotations", async (kind) => {
    const a = card(kind, 2, { designId: bcc.designId });
    const b = card(kind, 3, { designId: a.designId, apiVersion: "1.2.4" });
    const request = vi.fn()
      .mockResolvedValueOnce(json({ page: 1, total: 2, items: [a] }))
      .mockResolvedValueOnce(json({ page: 2, total: 2, items: [b] }))
      .mockResolvedValueOnce(json(linked(b)))
      .mockResolvedValueOnce(singlePage(a, b))
      .mockResolvedValueOnce(json({ ...linked(b), apiVersion: a.apiVersion }));
    const reader = ready(request);
    await expect(reader.listApis(kind)).resolves.toEqual([a, b]);
    await expect(reader.exact(kind, ref(kind, b))).resolves.toEqual(linked(b));
    expect(() => matchesContext(kind, linked(b), bcc)).toThrow("Связь с контекстом не подтверждена");
    await expect(reader.related(kind, bcc)).rejects.toThrow("Связь с контекстом не подтверждена");
    await expect(reader.exact(kind, ref(kind, b))).rejects.toThrow("apiVersion");
    for (const apiVersion of [null, "", "1.2", "1.2.3 ", undefined]) {
      await expect(reader.exact(kind, { ...ref(kind, b), apiVersion })).rejects.toThrow("apiVersion");
    }
    expect(request).toHaveBeenCalledTimes(5);
  });

  it("rejects ambiguous identities, repeated rows and changing totals", async () => {
    const a = card("qry", 2);
    const request = vi.fn().mockResolvedValueOnce(singlePage(a, card("qry", 3, { designId: a.designId })))
      .mockResolvedValueOnce(singlePage(a, a))
      .mockResolvedValueOnce(json({ page: 1, total: 2, items: [a] }))
      .mockResolvedValueOnce(json({ page: 2, total: 3, items: [card("qry", 3)] }));
    const reader = ready(request);
    await expect(reader.listApis("qry")).rejects.toThrow("неоднозначная");
    await expect(reader.listApis("qry")).rejects.toThrow("повторная");
    await expect(reader.listApis("qry")).rejects.toThrow("неполный");
  });
});

describe("bounded and cancellable reads", () => {
  const rows = Array.from({ length: 8 }, (_, i) => card("adc", i + 2));

  it("keeps registry order with at most four concurrent details", async () => {
    let release, active = 0, peak = 0;
    const first = new Promise((resolve) => { release = resolve; });
    const request = async (url) => {
      if (url.includes("?")) return singlePage(...rows);
      const row = rows.find((r) => url.endsWith(r.aggregateDesignId));
      peak = Math.max(peak, ++active);
      if (row === rows[0]) await first;
      if (row === rows[2]) release();
      await Promise.resolve();
      active--;
      return json(linked(row));
    };
    await expect(ready(request).related("adc", bcc)).resolves.toEqual(rows.map(linked));
    expect(peak).toBe(4);
  });

  it.each([403, 404, 503])("propagates detail HTTP %d and aborts siblings without starting more", async (status) => {
    const request = vi.fn((url) => {
      if (url.includes("?")) return singlePage(...rows);
      if (url.endsWith(rows[0].aggregateDesignId)) return json({}, status);
      return new Promise(() => {});
    });
    await expect(ready(request).related("adc", bcc)).rejects.toMatchObject({ status });
    expect(request).toHaveBeenCalledTimes(5);
    for (const [, { signal }] of request.mock.calls.slice(2)) expect(signal.aborted).toBe(true);
  });

  it("drops late JSON after switching context even if transport ignores abort", async () => {
    const controller = new globalThis.AbortController();
    const request = vi.fn(() => ({ status: 200, json: async () => {
      controller.abort();
      return { page: 1, total: 2, items: [bcc] };
    } }));
    await expect(ready(request).listBcc({ signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    await expect(ready(request).getBcc(bcc, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("forwards a context switch to outstanding details", async () => {
    const controller = new globalThis.AbortController();
    const request = vi.fn((url) => {
      if (url.includes("?")) return singlePage(...rows);
      if (url.endsWith(rows[1].aggregateDesignId)) controller.abort();
      return new Promise(() => {});
    });
    await expect(ready(request).related("adc", bcc, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(request).toHaveBeenCalledTimes(3);
    for (const [, { signal }] of request.mock.calls.slice(1)) expect(signal.aborted).toBe(true);
  });

  it("times out stalled transport and does not retry", async () => {
    vi.useFakeTimers();
    try {
      const request = vi.fn(() => new Promise(() => {}));
      const check = expect(ready(request).listBcc()).rejects.toThrow("время ожидания");
      await vi.advanceTimersByTimeAsync(15_000);
      await check;
      expect(request).toHaveBeenCalledTimes(1);
      expect(request.mock.calls[0][1].signal.aborted).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it("does not surface transport errors or malformed response bodies", async () => {
    const request = vi.fn().mockRejectedValueOnce(new Error("internal")).mockResolvedValueOnce(new Response("html"));
    await expect(ready(request).listBcc()).rejects.toThrow("Не удалось связаться с рабочим API.");
    await expect(ready(request).listBcc()).rejects.toThrow("некорректный JSON");
  });
});
