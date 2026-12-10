/**
 * Query API Canvas (DMA, вкладка 4) — реестр, документ, OpenAPI/Markdown и authoring-команды.
 *
 * Контракт (@AR, единственный источник DTO):
 *   docs/arch/design/query-api-canvas/3-command-api.md 0.1 — 5 authoring-команд:
 *     POST /api/v1/query-apis                       StartQueryApi
 *     POST /api/v1/query-apis/{id}/draft             SaveQueryApiDraft
 *     POST /api/v1/query-apis/{id}/publish           PublishQueryApi
 *     POST /api/v1/query-apis/{id}/revise            ReviseQueryApi
 *     POST /api/v1/query-apis/{id}/deprecate         DeprecateQueryApi
 *   docs/arch/design/query-api-canvas/4-query-api.md 0.1 — реестр, by-design 0..N, by-design/{apiVersion} 0/1,
 *     {id}, {id}/openapi, {id}/markdown, {id}/versions
 *   docs/arch/schemas/query-api.schema.json — формы элементов (method только GET)
 *
 * Идентичность: designId + apiVersion; queryApiId — id документа. Новая major = отдельный документ.
 * Это authoring API для Query API-документа, НЕ доменные GET-запросы.
 *
 * Не выдумываем (вердикты @AR 305da9ea, 6cca7d9e): responseDtos[].fields (аннотированный текст) → sourceFields,
 * fields[] не заполняем; consumers[].endpoints (свободный текст) → consumers[].sourceFields при endpoints: [].
 */

import { createCommandEngine, createMockStore, runCommand, CommandError, describeCommandError } from "./command-engine.js";
import { liveOn, liveJson as liveJsonShared } from "./live-transport";

export { CommandError, describeCommandError };

/* ── initQuery() → API (§4) ────────────────────────────────────── */

const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/**
 * consumers[].endpoints — вердикт @AR 6cca7d9e (schema query-api, bbe0ecc: в consumerDefinition добавлено sourceFields):
 * 'sourceFields' — клиент передаёт endpoints: [] и исходный текст в consumers[].sourceFields;
 * разнесение по endpoints[] — после подтверждения пользователем. Сплит по запятой запрещён (выдумывание структуры).
 * Publish требует, чтобы у каждого endpoint был потребитель с разрешёнными endpoints[] — проверяет сервис.
 */
export const CONSUMER_ENDPOINTS_MAPPING = "sourceFields";

/** Пустая строка таблицы игнорируется; служебные `_id` и селекторы с дефолтом (`method`) не считаются. */
const isBlankRow = (row) =>
  !Object.entries(row).some(([k, v]) => !k.startsWith("_") && k !== "method" && typeof v === "string" && v.trim() !== "");

export function isSemVer(v) {
  return SEMVER.test(String(v ?? ""));
}

export function queryStateToDocument(q) {
  return {
    contextName: q.contextName,
    apiVersion: String(q.version ?? "").trim(),
    endpoints: (q.endpoints || []).filter((e) => !isBlankRow(e)).map((e) => ({ method: e.method, uri: e.uri, description: e.description, responseDto: e.responseDto, mvSource: e.mvSource })),
    responseDtos: (q.responseDtos || []).filter((d) => !isBlankRow(d)).map((d) => {
      const dto = { name: d.name, fields: [] };
      if (d.fields?.trim()) dto.sourceFields = d.fields.trim(); // аннотации «← MV: table.column» — до подтверждения
      return dto;
    }),
    consumers: (q.consumers || []).filter((c) => !isBlankRow(c)).map((c) => {
      const consumer = { consumer: c.consumer, endpoints: [], purpose: c.purpose };
      if (c.endpoints?.trim()) consumer.sourceFields = c.endpoints.trim(); // исходный текст; разнесение — после подтверждения
      return consumer;
    }),
  };
}

/** API → initQuery(). */
export function detailToQueryState(d) {
  const uid = () => Math.random().toString(36).slice(2, 9);
  return {
    _apiId: d.queryApiId,
    _designId: d.designId,
    _apiVersionKey: d.apiVersion,
    _apiVersion: d.version,
    _apiStatus: d.status,
    contextName: d.contextName ?? "",
    version: d.apiVersion ?? "",
    endpoints: (d.endpoints ?? []).map((e) => ({ _id: uid(), method: e.method ?? "GET", uri: e.uri ?? "", description: e.description ?? "", responseDto: e.responseDto ?? "", mvSource: e.mvSource ?? "" })),
    responseDtos: (d.responseDtos ?? []).map((r) => {
      const confirmed = Array.isArray(r.fields) && r.fields.length ? r.fields.map((f) => `"${f.name}": ${f.type}${f.sourceColumn ? ` ← MV: ${f.sourceColumn}` : ""}`).join(", ") : "";
      return { _id: uid(), name: r.name ?? "", fields: confirmed || r.sourceFields || "" };
    }),
    consumers: (d.consumers ?? []).map((c) => ({
      _id: uid(),
      consumer: c.consumer ?? "",
      endpoints: (Array.isArray(c.endpoints) && c.endpoints.length ? c.endpoints.join(", ") : "") || c.sourceFields || "",
      purpose: c.purpose ?? "",
    })),
  };
}

/* ── Мок: authoring-команды + read-side ────────────────────────── */

function validateEndpoints(endpoints) {
  const reasons = [];
  for (const e of endpoints || []) {
    if (e.method !== "GET") reasons.push(`endpoints[].method '${e.method}' is not allowed: only GET`);
  }
  return reasons;
}

const ENGINE_CFG = {
  noun: "QueryApi",
  idField: "queryApiId",
  identityLabel: "designId+apiVersion",
  identityOf: (x) => `${x.designId}|${x.apiVersion}`,
  idOf: (d) => d.queryApiId,
  designOf: (d) => ({ designId: d.designId, apiVersion: d.apiVersion }),
  stateKeyOf: { apiVersion: "_apiVersionKey" },
  newId: () => crypto.randomUUID(),
  docOf: (x) => {
    const { designId, apiVersion, queryApiId, expectedVersion, version, status, reason, ...rest } = x;
    return rest;
  },
  fingerprintIgnore: [],
  validateStart: (r) => {
    const miss = ["designId", "contextName", "apiVersion"].filter((k) => !r[k] || !String(r[k]).trim());
    const reasons = miss.map((k) => `${k} is required at Start`);
    if (r.apiVersion && !isSemVer(r.apiVersion)) reasons.push("apiVersion must be SemVer");
    reasons.push(...validateEndpoints(r.endpoints));
    return reasons;
  },
  validatePublish: (d) => validateEndpoints(d.endpoints),
};

let store = null;
let engine = null;
function ensure() {
  if (!store) {
    store = createMockStore();
    engine = createCommandEngine(ENGINE_CFG, store);
  }
  return { store, engine };
}

export function resetMockQuery(seed = []) {
  store = createMockStore();
  engine = createCommandEngine(ENGINE_CFG, store);
  for (const d of seed) store.docs.set(d.queryApiId, JSON.parse(JSON.stringify(d)));
}

/* ── Read-side (4-query-api) ───────────────────────────────────── */

function card(d) {
  return {
    queryApiId: d.queryApiId,
    designId: d.designId,
    contextName: d.contextName,
    apiVersion: d.apiVersion,
    status: d.status,
    version: d.version,
    updatedAt: d.updatedAt ?? "2026-12-09T00:00:00Z",
  };
}

/** Реестр: полный filtered total; пустой список → total 0 / items [], не 404 (§9). */
export function listQueryApis(params = {}) {
  const { store } = ensure();
  const q = (params.q || "").toLowerCase();
  const all = [...store.docs.values()].filter(
    (d) =>
      (!params.designId || d.designId === params.designId) &&
      (!params.apiVersion || d.apiVersion === params.apiVersion) &&
      (!params.status || d.status === params.status) &&
      (!q || d.contextName.toLowerCase().includes(q))
  );
  all.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) || a.queryApiId.localeCompare(b.queryApiId));
  const page = Number(params.page) || 1;
  const pageSize = Number(params.pageSize) || 20;
  return Promise.resolve({ items: all.slice((page - 1) * pageSize, page * pageSize).map(card), total: all.length, page, pageSize });
}

export function listQueryApisByDesign(designId) {
  const { store } = ensure();
  return Promise.resolve([...store.docs.values()].filter((d) => d.designId === designId).map((d) => ({ ...d })));
}

export function getQueryApiByDesignVersion(designId, apiVersion) {
  const { store } = ensure();
  return Promise.resolve([...store.docs.values()].filter((d) => d.designId === designId && d.apiVersion === apiVersion).map((d) => ({ ...d })));
}

export function getQueryApi(id) {
  const { store } = ensure();
  const d = store.docs.get(id);
  return d ? Promise.resolve({ ...d }) : Promise.reject(new CommandError(404, "QueryApi not found"));
}

/* ── OpenAPI и Markdown: детерминированы из документа (§4) ─────── */

function schemaOf(dto) {
  const props = Object.fromEntries((dto.fields || []).map((f) => [f.name, { type: f.type?.toLowerCase() || "string", description: [f.sourceColumn ? `← MV: ${f.sourceColumn}` : "", f.computedExpression ? `= ${f.computedExpression}` : ""].filter(Boolean).join(" ") || undefined }]));
  const schema = { type: "object", properties: props };
  const required = (dto.fields || []).filter((f) => f.required).map((f) => f.name);
  if (required.length) schema.required = required;
  if (dto.sourceFields) schema.description = `Unresolved source fields: ${dto.sourceFields}`;
  if (dto.isList) {
    schema.type = "array";
    schema.items = { type: "object", properties: props };
    if (dto.pagination) schema["x-pagination"] = dto.pagination;
  }
  return schema;
}

/** OpenAPI 3.1 из документа: только GET; info.version = apiVersion; статус — только x-dtf-status. */
export function queryApiOpenApi(d) {
  const paths = {};
  for (const e of [...(d.endpoints || [])].sort((a, b) => a.uri.localeCompare(b.uri))) {
    paths[e.uri] = {
      get: {
        operationId: e.description || e.uri,
        summary: e.description,
        tags: [d.contextName],
        responses: { "200": { description: "OK", content: { "application/json": { schema: { $ref: `#/components/schemas/${e.responseDto}` } } } } },
        "x-mv-source": e.mvSource, // расширение уровня операции: источник MV этого Read Scenario
      },
    };
  }
  const schemas = {};
  for (const r of [...(d.responseDtos || [])].sort((a, b) => a.name.localeCompare(b.name))) schemas[r.name] = schemaOf(r);
  return {
    openapi: "3.1.0",
    info: { title: `${d.contextName} Query API`, version: d.apiVersion },
    paths,
    components: { schemas },
    "x-dtf-status": d.status ?? "Draft",
  };
}

/** Канонический Markdown: те же данные, детерминированно. */
export function queryApiMarkdown(d) {
  const esc = (s) => String(s ?? "").replace(/\n/g, " ");
  const lines = [`# Query API: ${d.contextName} ${d.apiVersion}`, "", `- designId: ${d.designId}`, `- apiVersion: ${d.apiVersion}`, `- status: ${d.status}`, `- version: ${d.version}`, "", "## Endpoints"];
  for (const e of [...(d.endpoints || [])].sort((a, b) => a.uri.localeCompare(b.uri))) lines.push(`- ${e.method} ${e.uri} → ${e.responseDto} ← MV: ${esc(e.mvSource)} — ${esc(e.description)}`);
  lines.push("", "## Response DTOs");
  for (const r of [...(d.responseDtos || [])].sort((a, b) => a.name.localeCompare(b.name))) {
    lines.push(`- ${r.name}${r.isList ? " (list)" : ""}`);
    for (const f of r.fields || []) lines.push(`  - ${f.name}: ${f.type}${f.sourceColumn ? ` ← MV: ${f.sourceColumn}` : ""}${f.computedExpression ? ` = ${f.computedExpression}` : ""}`);
    if (r.sourceFields) lines.push(`  - unresolved: ${esc(r.sourceFields)}`);
  }
  lines.push("", "## Consumers");
  for (const c of d.consumers || []) lines.push(`- ${c.consumer}: ${esc((c.endpoints || []).join(", ") || c.sourceFields || "")} — ${esc(c.purpose)}`);
  return lines.join("\n") + "\n";
}

/* ── Authoring-команды ─────────────────────────────────────────── */


/* -- Live transport Query API (FE-004 stage 2) ----------------------
 * Written against the DTO (query-api-api/src/http.rs), not the current Gravitee spec:
 * the spec is stale until @DO re-imports after the 4th mrd:-SHA. Identity: designId + apiVersion; id: queryApiId.
 * Acceptance "spec == runtime" for FE-004 happens only after that re-import (@AR 67715731).
 */
const QUERY_ARTIFACT = "query-apis";
const liveJson = (method, path, body) => liveJsonShared(QUERY_ARTIFACT, method, path, body, CommandError);

function fromLiveQuery(r, q, designId) {
  const response = { version: r?.version, status: r?.status, result: r?.result ?? "Success", reasons: r?.reasons ?? [] };
  const next = {
    ...q,
    _apiId: r?.queryApiId ?? q._apiId,
    _designId: r?.designId ?? designId ?? q._designId,
    _apiVersion: r?.version ?? q._apiVersion,
    _apiVersionKey: r?.apiVersion ?? q._apiVersionKey,
    _apiStatus: r?.status ?? q._apiStatus,
    _apiResult: response.result,
    _apiReasons: response.reasons,
  };
  return { response, next };
}

async function liveQueryCommand(kind, q, { designId, reason }) {
  const doc = queryStateToDocument(q);
  const id = q._apiId;
  const expectedVersion = q._apiVersion;
  if (kind === "start") {
    if (!designId) throw new CommandError(0, "Нет designId — выберите контекст во вкладке 0");
    const r = await liveJson("POST", "", { designId, ...doc });
    return fromLiveQuery(r, q, designId);
  }
  if (!id) throw new CommandError(0, "Документ ещё не создан: сначала Start");
  if (kind === "save") {
    const r = await liveJson("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion, ...doc });
    return fromLiveQuery(r, q);
  }
  const body = kind === "deprecate" ? { expectedVersion, reason } : { expectedVersion };
  const r = await liveJson("POST", `/${encodeURIComponent(id)}/${kind}`, body);
  return fromLiveQuery(r, q);
}

/** Live read: Query API documents of the design (0..N). */
export async function loadQueryByDesignLive(designId) {
  if (!liveOn()) return null;
  const arr = await liveJson("GET", `/by-design/${encodeURIComponent(designId)}`);
  return Array.isArray(arr) ? arr : [];
}

export async function executeQueryCommand(kind, q, { designId, writeEnabled = true, reason = "" } = {}) {
  if (liveOn()) return liveQueryCommand(kind, q, { designId, reason });
  const { engine } = ensure();
  const doc = queryStateToDocument(q);
  if (kind === "start" && !designId) throw new CommandError(0, "Нет designId — выберите контекст во вкладке 0");
  const state = { ...q, __startRequest: designId ? { designId, ...doc } : null, __saveRequest: doc };
  return runCommand(engine, kind, state, { writeEnabled, reason });
}

export async function saveQueryApi(q, opts) {
  return executeQueryCommand(q._apiId ? "save" : "start", q, opts);
}

export function isWriteEnabled(settings) {
  const s = typeof settings === "object" ? settings : { writeEnabled: true };
  return Boolean(s.writeEnabled);
}
