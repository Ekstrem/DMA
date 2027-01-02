import { describe, expect, it, vi } from "vitest";
import { createLiveDmaWriter } from "../lib/live-dma-writer.js";
import { formFromDetail, newForm } from "../lib/live-form-state.js";

const origin = "https://registry.example.invalid";
const design = "aaaaaaaa-aaaa-4000-8000-aaaaaaaaaaaa";
const document = "bbbbbbbb-bbbb-4000-8000-bbbbbbbbbbbb";
const parentId = "cccccccc-cccc-4000-8000-cccccccccccc";
const hash = "1".repeat(64);
const fields = { project: "DTF", migration: { labels: [1, "two"], legacy: true } };
const link = { project: "DTF", producerServiceDesignId: parentId };
const meta = { project: "DTF", status: "Draft", modelEdition: "1.3", revision: 4, sourceFieldsHash: hash, contentHash: "2".repeat(64) };
const bcc = { ...meta, status: "Published", id: parentId, designId: parentId, name: "Context", sourceFields: fields };
const version = "2.10.1";
const responseDto = { aggregateId: "Guid", version: "long", result: "Success", reasons: "string[]", isSuccess: true };
const api = { contextName: "API", apiVersion: version, endpoints: [], uriName: "records", noEndpointsReason: "No HTTP" };
const view = { tableName: "rows", type: "Основная", queryApi: "GET /rows", readModelClass: "Row", columns: [], projections: [], indexes: [] };
const docs = {
  bcc: { name: "Context", purpose: null, classification: "Core", role: "Gateway", subdomain: "legacy", relationships: [],
    inbound: [], outbound: [], decisions: [], assumptions: [], language: [] },
  adc: { aggregateKey: "record", name: "Record", createdWhen: "Ingest", description: "initial", noEventsReason: "Pending",
    states: [{ name: "Open", isInitial: true, isTerminal: false }], transitions: [],
    commands: [{ name: "Add", inputVo: ["Key"], description: "Add record", initialState: "Open" }], events: [],
    invariants: [{ text: "positive", validator: "Positive", domainResult: "Exception" }],
    policies: [{ condition: "if", action: "then" }],
    valueObjects: [{ name: "Key", isRoot: true, attributes: [{ name: "id", type: "Guid", cardinality: "1", required: true }] }] },
  cmd: { ...api, responseDto, sourceResponseDto: "legacy", busEvents: [],
    requestDtos: [{ name: "AddRequest", sourceFields: "raw fields", fields: [{ name: "id", type: "Guid", required: true, source: "uri", voCorrelation: "key" }] }] },
  qry: { ...api, responseDtos: [{ name: "Rows", isList: true, items: [{ id: 7 }], pagination: { page: 1, total: 1, pageSize: 10, sort: "rows.id:asc" },
    fields: [{ name: "id", type: "int", sourceColumn: "rows.id" }] }],
    consumers: [{ consumer: "Admin", endpoints: [], purpose: "Read", sourceFields: "notes" }] },
  mv: { contextName: "Context", views: [{ ...view, viewKey: "stable-key", sourceFields: "unparsed", projectionExceptions: [{ event: "Ignore", reason: "irrelevant" }],
    projections: [{ event: "Added", action: "INSERT", affected: ["id"] }], indexDefinitions: [{ name: "pk_rows", kind: "PrimaryKey", columns: ["id"] }] }] },
};
const ids = { bcc: "id", adc: "aggregateDesignId", cmd: "commandApiId", qry: "queryApiId", mv: "materializedViewId" };
const paths = { bcc: "bounded-contexts", adc: "aggregate-designs", cmd: "command-apis", qry: "query-apis", mv: "materialized-views" };
const kinds = Object.keys(paths);
const isChild = (kind) => kind === "adc" || kind === "mv";
const docId = (kind) => kind === "bcc" ? design : document;
const response = (data, status = 200) => ({ status, json: async () => data });

function input(kind = "bcc", action = "save") {
  const parent = isChild(kind) ? bcc : null;
  if (action === "start") {
    const state = { ...newForm(kind, parent), _designId: design };
    if (kind === "bcc") Object.assign(state, { name: "New", project: "DTF", subdomain: "New group" });
    if (kind === "adc") Object.assign(state, { name: "New", _aggregateKey: "new", createdWhen: "Created", noEventsReason: "Pending" });
    if (kind === "mv") state.views = [{ ...view }];
    if (docs[kind].apiVersion) Object.assign(state, { contextName: "Standalone", version, project: "DTF", noEndpointsReason: "None" });
    return { kind, action, original: null, state, bcc: parent };
  }
  const original = { ...meta, [ids[kind]]: docId(kind), designId: design, ...docs[kind],
    sourceFields: { ...fields, ...(parent ? link : {}) }, verification: { result: "consistent" } };
  if (action === "revise") original.status = "Published";
  return { kind, action, original, state: formFromDetail(kind, original), bcc: parent, reason: "Retired" };
}

// Synthetic in-memory transport only. No fallback to the application's demo engine.
function fixture(command, overrides = {}) {
  const { kind, action, original } = command;
  const id = docId(kind);
  const status = { start: "Draft", save: "Draft", publish: "Published", revise: "Draft", deprecate: "Deprecated" }[action];
  const result = original ? { ...original, status } : { ...meta, [ids[kind]]: id, designId: design, revision: 1, modelEdition: "1.0" };
  const reader = { exact: vi.fn(async (_kind, ref) => ref.id === parentId ? bcc : request.mock.calls.length ? result : original) };
  const request = vi.fn(async (_, options) => {
    const body = JSON.parse(options.body);
    if (!original) Object.assign(result, body);
    if (kind === "mv" && !original) result.views[0].viewKey = "generated";
    const { designId, revision, modelEdition, sourceFieldsHash, aggregateKey, apiVersion } = result;
    return response({ [kind === "bcc" ? "aggregateId" : ids[kind]]: id, status, designId, revision, modelEdition,
      sourceFieldsHash, aggregateKey, apiVersion, result: "Success", isSuccess: true, reasons: [] });
  });
  const writer = createLiveDmaWriter({ apiOrigin: origin, canWrite: true, getAccessToken: () => "test-token", reader, request, ...overrides });
  return { run: () => writer.execute(command), reader, request, result, sent: () => JSON.parse(request.mock.calls[0][1].body) };
}

describe.each(kinds)("explicit %s commands", (kind) => {
  it.each(["start", "save", "publish", "revise", "deprecate"])("%s uses a single authorized POST and exact GET", async (action) => {
    const command = input(kind, action);
    const { request, reader, result, sent, run } = fixture(command);
    expect(request).not.toHaveBeenCalled();
    await expect(run()).resolves.toBe(result);
    const ref = { id: docId(kind), designId: design, ...(docs[kind].apiVersion ? { apiVersion: version } : {}) };
    const reads = reader.exact.mock.calls.map(([type, key]) => [type, key]);
    expect(reads).toEqual([
      ...(isChild(kind) ? [["bcc", { id: parentId, designId: parentId }]] : []),
      ...(action === "start" ? [] : [[kind, ref]]), [kind, ref],
    ]);
    const suffix = action === "start" ? "" : `/${docId(kind)}/${action === "save" ? "draft" : action}`;
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(`${origin}/api/v1/${paths[kind]}${suffix}`, expect.objectContaining({
      method: "POST", credentials: "omit", cache: "no-store", redirect: "error",
      headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: "Bearer test-token" },
    }));
    const body = sent();
    if (action === "start") {
      expect(body.designId).toBe(design);
      expect(body.sourceFields).toEqual(isChild(kind) ? link : { project: "DTF" });
      expect(body).not.toHaveProperty("expectedRevision");
      if (kind === "bcc") {
        expect(body.subdomain).toBe("New group");
        expect(body).not.toHaveProperty("classification");
        expect(body).not.toHaveProperty("role");
      }
      if (kind === "adc") expect(body).toMatchObject({ aggregateKey: "new", noEventsReason: "Pending" });
      if (kind === "mv") expect(body.views).toEqual([view]);
      if (docs[kind].apiVersion) expect(body).toMatchObject({ apiVersion: version, noEndpointsReason: "None" });
      if (kind === "cmd") expect(body.responseDto).toEqual(responseDto);
    } else if (action === "save") {
      const { aggregateKey, ...draft } = docs[kind];
      expect(body).toEqual({ expectedRevision: 4, expectedSourceFieldsHash: hash, ...draft, sourceFields: command.original.sourceFields });
    } else {
      expect(body).toEqual({ expectedRevision: 4, ...(action === "deprecate" ? { reason: "Retired" } : {}) });
    }
  });
});

it.each(kinds)("applies %s edits without erasing unrepresented fields or annotations", async (kind) => {
  const cmd = input(kind);
  const before = globalThis.structuredClone(cmd.original);
  const { result, run, sent } = fixture(cmd);
  if (kind === "adc") {
    cmd.state.commands[0].description = "Changed";
    result.commands = [{ ...before.commands[0], description: "Changed" }];
  } else if (kind === "mv") {
    cmd.state.views[0].readModelClass = "NewRow";
    result.views = [{ ...before.views[0], readModelClass: "NewRow" }];
  } else {
    const key = kind === "bcc" ? "subdomain" : "uriName";
    result[key] = cmd.state[key] = "changed";
  }
  Object.assign(result, { revision: 5, modelEdition: "1.4" });
  await expect(run()).resolves.toBe(result);
  for (const key of Object.keys(docs[kind])) if (key !== "aggregateKey") expect(sent()[key]).toEqual(result[key]);
  expect(sent().sourceFields).toEqual(before.sourceFields);
  expect(cmd.original).toEqual(before);
});

it("accepts annotation-only changes with the same revision and a new source hash", async () => {
  const cmd = input();
  const { result, run } = fixture(cmd);
  cmd.state.project = "Chat";
  Object.assign(result, { project: "Chat", sourceFields: { ...fields, project: "Chat" }, sourceFieldsHash: "3".repeat(64) });
  await expect(run()).resolves.toBe(result);
});

it.each([{ canWrite: false }, { canWrite: "true" }, { apiOrigin: "http://registry.example.invalid" }, { apiOrigin: `${origin}/path` },
  { getAccessToken: () => null }, { getAccessToken: () => { throw Error("sensitive"); } }])("fails closed before any I/O", async (overrides) => {
  const { run, reader, request } = fixture(input(), overrides);
  await expect(run()).rejects.not.toThrow("sensitive");
  expect(request).not.toHaveBeenCalled();
  expect(reader.exact).not.toHaveBeenCalled();
});

it.each([
  ["bcc", { revision: 5 }], ["bcc", { subdomain: "drift" }], ["bcc", { sourceFieldsHash: "b".repeat(64) }],
  ["bcc", { status: "Published" }], ["adc", { aggregateKey: "other" }], ["cmd", { apiVersion: "1.0.1" }],
])("rejects stale %s before dispatch", async (kind, change) => {
  const cmd = input(kind);
  const { reader, run, request } = fixture(cmd);
  reader.exact.mockImplementation(async (type) => type === kind ? { ...cmd.original, ...change } : bcc);
  await expect(run()).rejects.toMatchObject({ status: 409 });
  expect(request).not.toHaveBeenCalled();
});

it.each(["cmd", "qry"])("never guesses a BCC link or silently downgrades %s", async (kind) => {
  const cmd = input(kind);
  const { run, request } = fixture(cmd);
  cmd.bcc = bcc;
  await expect(run()).rejects.toThrow("связи API");
  cmd.bcc = null;
  cmd.state.version = "4.0.0";
  await expect(run()).rejects.toThrow("apiVersion");
  cmd.state.version = version;
  cmd.original.routeProfile = "versioned-split-v1";
  await expect(run()).rejects.toThrow("формат");
  expect(request).not.toHaveBeenCalled();
});

it.each(["adc", "mv"])("requires the exact parent of %s", async (kind) => {
  const cmd = input(kind);
  const { run, request } = fixture(cmd);
  cmd.original.sourceFields.producerServiceDesignId = design;
  await expect(run()).rejects.toThrow("связь");
  expect(request).not.toHaveBeenCalled();
});

it.each(["cmd", "qry"])("requires an explicit project to start a standalone %s", async (kind) => {
  const cmd = input(kind, "start");
  cmd.state.project = "";
  const { run, request } = fixture(cmd);
  await expect(run()).rejects.toThrow("проект");
  expect(request).not.toHaveBeenCalled();
});

it("does not replace confirmed command fields with synthetic text", async () => {
  const cmd = input("cmd");
  cmd.state.requestDtos[0].fields = "replacement";
  const { run, request } = fixture(cmd);
  await expect(run()).rejects.toThrow("потери");
  expect(request).not.toHaveBeenCalled();
});

it.each(["missing CAS", "legacy version", "stale state", "wrong action", "terminal", "no reason"])("blocks %s before dispatch", async (failure) => {
  const cmd = input();
  if (failure === "missing CAS") cmd.original.sourceFieldsHash = null;
  if (failure === "legacy version") Object.assign(cmd.original, { version: 4, revision: undefined });
  if (failure === "stale state") cmd.state._apiRevision--;
  if (failure === "wrong action") cmd.action = "delete";
  if (failure === "terminal") cmd.original.status = "Deprecated";
  if (failure === "no reason") Object.assign(cmd, { action: "deprecate", reason: " " });
  const { run, request } = fixture(cmd);
  await expect(run()).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
});

it("cancels before dispatch without exposing an abort reason", async () => {
  const controller = new globalThis.AbortController();
  const cmd = { ...input(), signal: controller.signal };
  const { run, request } = fixture(cmd, { getAccessToken: () => { controller.abort(Error("sensitive")); return "late"; } });
  await expect(run()).rejects.not.toThrow("sensitive");
  expect(request).not.toHaveBeenCalled();
});

it("treats cancellation during POST as unknown and blocks a second click", async () => {
  const controller = new globalThis.AbortController();
  const { request, run } = fixture({ ...input(), signal: controller.signal });
  request.mockImplementation(() => { controller.abort(); return new Promise(() => {}); });
  const pending = run();
  await expect(run()).rejects.toThrow("Дождитесь");
  await expect(pending).rejects.toMatchObject({ unknownOutcome: true });
  expect(request).toHaveBeenCalledTimes(1);
});

it.each([400, 401, 403, 404, 409])("never exposes HTTP %d body text", async (status) => {
  const { request, run } = fixture(input());
  request.mockResolvedValue(response({ message: "sensitive" }, status));
  const error = await run().catch((e) => e);
  expect(error.status).toBe(status);
  expect(error.message).not.toContain("sensitive");
  expect(error.unknownOutcome).toBeFalsy();
});

it.each(["transport", "server", "invalid receipt", "readback", "status", "wrong data", "wrong id", "stale revision", "revision jump", "hash drift"])("unknown %s never retries", async (mode) => {
  const cmd = input();
  const { reader, request, result, run } = fixture(cmd);
  if (mode === "transport") request.mockRejectedValue(Error("sensitive"));
  if (mode === "server") request.mockResolvedValue(response({}, 503));
  if (mode === "invalid receipt") request.mockResolvedValue(response({ isSuccess: true }));
  if (mode === "readback") reader.exact.mockResolvedValueOnce(cmd.original).mockRejectedValueOnce(Error("sensitive"));
  if (mode === "status") result.status = "Published";
  if (mode === "wrong data") result.name = "Other";
  if (mode === "wrong id") result.id = parentId;
  if (mode === "stale revision") result.name = cmd.state.name = "Changed";
  if (mode === "revision jump") Object.assign(result, { revision: 6, modelEdition: "1.5" });
  if (mode === "hash drift") result.sourceFieldsHash = "a".repeat(64);
  for (let i = 0; i < 2; i++) await expect(run()).rejects.toMatchObject({ unknownOutcome: true, message: expect.not.stringContaining("sensitive") });
  expect(request).toHaveBeenCalledTimes(1);
});
