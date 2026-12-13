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
 * Не выдумываем (вердикты @AR 305da9ea, 6cca7d9e): структура — только из подтверждённых человеком полей,
 * свободный текст формы — в legacy-слой. ФАКТ по исходнику+канону (2026-12-10, найдено живым прогоном):
 * canonical место текста — ПОЛЕ ДОКУМЕНТА `sourceFields` (объект, additionalProperties: true). На уровне
 * Response DTO такого поля в каноне НЕТ (`additionalProperties: false`), а `consumerDefinition.sourceFields`
 * в каноне описано строкой, тогда как DTO ждёт map (`SourceFields = BTreeMap<String, Value>`) — противоречие
 * канон↔DTO. Поэтому клиент не отправляет per-DTO/per-consumer sourceFields вовсе, а текст кладёт в
 * документный `sourceFields` (ключи `responseDto:<имя>` и `consumer:<имя>.endpoints`).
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

/* ── Структура Response DTO и канонические endpoints потребителей (FE-015, решение @AR 7366dec1)
 *
 * Канон (6cca7d9e): свободный текст → `source*`, структуру подтверждает ЧЕЛОВЕК. Поэтому:
 *  - `fields[]` заполняются ТОЛЬКО из строк, которые человек ввёл в структурированном редакторе (`_fields`);
 *  - `consumers[].endpoints[]` — только из явных строк (`_endpoints`), сплит свободного текста запрещён;
 *  - исходный текст (`sourceText` формы) по-прежнему уходит в `sourceFields` и структуру не порождает.
 * Правила ниже повторяют сервисные (query-api-domain/src/validation.rs @ c97b4c4) — их требует Publish, а часть и Draft.
 */

/** Типы полей Response DTO — enum `ResponseFieldType` сервиса (без fallback: неизвестное значение → 400). */
export const QUERY_FIELD_TYPES = ["String", "Int32", "Int64", "Number", "Boolean", "Uuid", "DateTime", "Array", "Object"];

/** Направления сортировки пагинации: сервис принимает `table.column:asc|desc`. */
export const QUERY_SORT_DIRECTIONS = ["asc", "desc"];

const blank = (v) => typeof v !== "string" || v.trim() === "";

/** Канонические поля DTO из строк редактора; неполная строка не отправляется (структуру подтверждает человек). */
export function structuredFieldsOf(dto) {
  return (dto?._fields ?? [])
    .filter((f) => !blank(f.name) && !blank(f.type))
    .filter((f) => !blank(f.sourceColumn) || !blank(f.computedExpression))
    .map((f) => ({
      name: f.name.trim(),
      type: f.type,
      ...(blank(f.sourceColumn) ? {} : { sourceColumn: f.sourceColumn.trim() }),
      ...(blank(f.computedExpression) ? {} : { computedExpression: f.computedExpression.trim() }),
    }));
}

/** Канонические endpoints потребителя: только явные строки-URI (никакого сплита текста). */
export function consumerEndpointsOf(consumer) {
  return (consumer?._endpoints ?? []).map((e) => String(e.uri ?? "").trim()).filter(Boolean);
}

/** Пагинация list-DTO из полей формы: значения по умолчанию — только структурные (page 1, pageSize 20, total 0). */
export function paginationOf(dto) {
  const p = dto?._pagination ?? {};
  const num = (v, d) => (Number.isFinite(Number(v)) && String(v ?? "").trim() !== "" ? Number(v) : d);
  return {
    page: num(p.page, 1),
    pageSize: num(p.pageSize, 20),
    total: num(p.total, 0),
    sort: String(p.sort ?? "").trim(),
  };
}

/**
 * Legacy-текст формы → ДОКУМЕНТНЫЙ `sourceFields` (объект). Используется только для ЧТЕНИЯ старых документов:
 * пока DTO потребителя ждал map (до 0fff904), клиент клал текст потребителя сюда, под ключ
 * `consumer:<имя>.endpoints`. Ключи стабильные: `responseDto:<имя>`, `consumer:<имя>.endpoints`.
 */
export function sourceFieldsOf(q) {
  const out = {};
  for (const d of q.responseDtos || []) {
    const name = String(d.name ?? "").trim();
    const text = String(d.fields ?? "").trim();
    if (name && text) out[`responseDto:${name}`] = text;
  }
  for (const c of q.consumers || []) {
    const name = String(c.consumer ?? "").trim();
    const text = String(c.endpoints ?? "").trim();
    if (name && text) out[`consumer:${name}.endpoints`] = text;
  }
  return out;
}

export function queryStateToDocument(q) {
  // в документный map уходят только тексты DTO; текст потребителя — строкой в его собственном sourceFields
  const dtoLegacy = Object.fromEntries(Object.entries(sourceFieldsOf(q)).filter(([k]) => k.startsWith("responseDto:")));
  return {
    contextName: q.contextName,
    apiVersion: String(q.version ?? "").trim(),
    endpoints: (q.endpoints || []).filter((e) => !isBlankRow(e)).map((e) => ({ method: e.method, uri: e.uri, description: e.description, responseDto: e.responseDto, mvSource: e.mvSource })),
    responseDtos: (q.responseDtos || []).filter((d) => !isBlankRow(d)).map((d) => {
      const fields = structuredFieldsOf(d);
      const dto = { name: d.name, fields };
      if (fields.length) {
        // структура подтверждена человеком: list-DTO несёт items (пустой массив — валидная страница) и пагинацию
        if (d._isList) {
          dto.isList = true;
          dto.items = [];
          dto.pagination = paginationOf(d);
        }
      }
      return dto; // per-DTO sourceFields не отправляем: в каноне поля нет, DTO его не принимает
    }),
    consumers: (q.consumers || []).filter((c) => !isBlankRow(c)).map((c) => ({
      consumer: c.consumer,
      endpoints: consumerEndpointsOf(c),
      purpose: c.purpose,
      // канон: «свободный текст формы — строка в source*» (@AR 67f73675); DTO — Option<String> с 0fff904
      ...(String(c.endpoints ?? "").trim() ? { sourceFields: String(c.endpoints).trim() } : {}),
    })),
    ...(Object.keys(dtoLegacy).length ? { sourceFields: dtoLegacy } : {}),
  };
}

/** API → initQuery(). Legacy-текст читается из ДОКУМЕНТНОГО `sourceFields` (ключи см. sourceFieldsOf). */
export function detailToQueryState(d) {
  const uid = () => Math.random().toString(36).slice(2, 9);
  const legacy = d.sourceFields && typeof d.sourceFields === "object" ? d.sourceFields : {};
  return {
    _apiId: d.queryApiId,
    _designId: d.designId,
    _apiVersionKey: d.apiVersion,
    _apiRevision: d.revision ?? null,
    _modelEdition: d.modelEdition ?? null,
    _apiVersion: d.version ?? null,
    _apiStatus: d.status,
    contextName: d.contextName ?? "",
    version: d.apiVersion ?? "",
    endpoints: (d.endpoints ?? []).map((e) => ({ _id: uid(), method: e.method ?? "GET", uri: e.uri ?? "", description: e.description ?? "", responseDto: e.responseDto ?? "", mvSource: e.mvSource ?? "" })),
    responseDtos: (d.responseDtos ?? []).map((r) => {
      const confirmed = Array.isArray(r.fields) && r.fields.length ? r.fields.map((f) => `"${f.name}": ${f.type}${f.sourceColumn ? ` ← MV: ${f.sourceColumn}` : ""}`).join(", ") : "";
      return {
        _id: uid(),
        name: r.name ?? "",
        fields: confirmed || legacy[`responseDto:${r.name}`] || "",
        // структура из сервиса → строки редактора (roundtrip без потерь)
        _fields: (r.fields ?? []).map((f) => ({ _id: uid(), name: f.name ?? "", type: f.type ?? "", sourceColumn: f.sourceColumn ?? "", computedExpression: f.computedExpression ?? "" })),
        _isList: r.isList === true,
        _pagination: { page: r.pagination?.page ?? 1, pageSize: r.pagination?.pageSize ?? 20, total: r.pagination?.total ?? 0, sort: r.pagination?.sort ?? "" },
      };
    }),
    consumers: (d.consumers ?? []).map((c) => ({
      _id: uid(),
      consumer: c.consumer ?? "",
      // приоритет: канонические endpoints → строка потребителя (новый формат, 0fff904) → документный map (старые документы)
      endpoints:
        (Array.isArray(c.endpoints) && c.endpoints.length ? c.endpoints.join(", ") : "") ||
        (typeof c.sourceFields === "string" && c.sourceFields.trim() ? c.sourceFields : "") ||
        legacy[`consumer:${c.consumer}.endpoints`] ||
        "",
      _endpoints: (c.endpoints ?? []).map((uri) => ({ _id: uid(), uri })),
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

/* ── Блокеры формы (зеркало сервисных правил, validation.rs @ c97b4c4) ───────────
 * Draft-правила сервис проверяет и на Start/SaveDraft, publish-правила — только на Publish.
 * Клиент показывает их ДО отправки (механизм publishBlockers, как у MV/ADC), чтобы пользователь
 * не получал общий текст сервиса. Структуру при этом по-прежнему подтверждает человек.
 */

const URI_OK = /^\/api\/v/;
const SOURCE_COLUMN = /^[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*$/;
const SORT_VALUE = /^([A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*):(asc|desc)$/;
const TABLE_COLUMN = /[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_][A-Za-z0-9_]*/;

/** «GET /api/v1/x» → «/api/v1/x»; иначе пусто (сервис: consumer_endpoint_uri). */
function consumerUriOf(value) {
  const t = String(value ?? "").trim();
  if (t.startsWith("GET ")) return t.slice(4).trim();
  return t.startsWith("/") ? t : "";
}

/** Причины, которые сервис проверяет уже в Draft (Start/SaveDraft). */
export function queryDraftReasons(doc) {
  const reasons = [];
  // identity (validation.rs): contextName 1..=160, apiVersion — SemVer. Найдено живым прогоном 2026-12-10:
  // форма по умолчанию несла version="1" → сервис отвечал «malformed identity», блокеры этого не видели.
  const ctx = String(doc.contextName ?? "").trim();
  if (!ctx || ctx.length > 160) reasons.push("contextName must contain 1..=160 Unicode scalar values");
  if (!isSemVer(doc.apiVersion)) reasons.push(`apiVersion '${doc.apiVersion ?? ""}' must be valid SemVer (например 1.0.0)`);
  const uris = new Set();
  const routes = new Set();
  for (const e of doc.endpoints || []) {
    if (blank(e.uri) || !URI_OK.test(e.uri) || /\s/.test(e.uri)) reasons.push(`endpoint URI '${e.uri ?? ""}' is invalid`);
    if (blank(e.description) || blank(e.responseDto) || blank(e.mvSource)) reasons.push(`endpoint '${e.uri ?? ""}' requires description, responseDto and mvSource`);
    const key = `${e.method}|${e.uri}`;
    if (routes.has(key)) reasons.push(`duplicate GET route '${e.uri}'`);
    routes.add(key);
    uris.add(e.uri);
  }
  const dtoNames = new Set();
  for (const dto of doc.responseDtos || []) {
    const name = String(dto.name ?? "").trim();
    if (!name || dtoNames.has(name.toLowerCase())) reasons.push("responseDto names are required and case-insensitively unique");
    dtoNames.add(name.toLowerCase());
    const endpointsForDto = (doc.endpoints || []).filter((e) => e.responseDto === name);
    const fieldNames = new Set();
    for (const f of dto.fields || []) {
      const fn = String(f.name ?? "").trim();
      if (!fn || fieldNames.has(fn.toLowerCase())) reasons.push(`DTO '${name}' has a blank or duplicate field`);
      fieldNames.add(fn.toLowerCase());
      const computed = String(f.computedExpression ?? "").trim();
      const source = String(f.sourceColumn ?? "").trim();
      if (!source && !computed) reasons.push(`field '${name}.${fn}' has no MV source`);
      if (source && !SOURCE_COLUMN.test(source)) reasons.push(`field '${name}.${fn}' sourceColumn must be table.column`);
      if (computed && !TABLE_COLUMN.test(computed)) reasons.push(`computed field '${name}.${fn}' must reference table.column inputs`);
      for (const ep of endpointsForDto) {
        const table = (source || TABLE_COLUMN.exec(computed)?.[0] || "").split(".")[0];
        if (table && table !== ep.mvSource) reasons.push(`field '${name}.${fn}' is not sourced from endpoint MV '${ep.mvSource}'`);
      }
    }
    if (dto.isList) {
      const p = dto.pagination ?? {};
      const sort = String(p.sort ?? "").trim();
      const okPagination = Number(p.page) >= 1 && Number(p.pageSize) >= 1 && Number(p.pageSize) <= 100 && Number(p.total) >= 0 && SORT_VALUE.test(sort);
      if (!okPagination) reasons.push(`list DTO '${name}' has invalid 1-based pagination/sort`);
      const m = SORT_VALUE.exec(sort);
      const sortTable = m ? m[1].split(".")[0] : "";
      for (const ep of endpointsForDto) {
        if (sortTable && sortTable !== ep.mvSource) reasons.push(`sort for '${name}' is not an indexed column of '${ep.mvSource}'`);
      }
    } else if (dto.items !== undefined || dto.pagination !== undefined) {
      reasons.push(`detail DTO '${name}' cannot declare list items/pagination`);
    }
  }
  const consumerNames = new Set();
  for (const c of doc.consumers || []) {
    const name = String(c.consumer ?? "").trim();
    if (!name || consumerNames.has(name.toLowerCase())) reasons.push("consumer names are required and case-insensitively unique");
    consumerNames.add(name.toLowerCase());
    for (const uri of c.endpoints || []) {
      const normalized = consumerUriOf(uri);
      if (!normalized || !uris.has(normalized)) reasons.push(`consumer '${name}' references unknown GET endpoint '${uri}'`);
    }
  }
  for (const e of doc.endpoints || []) {
    const dto = (doc.responseDtos || []).find((d) => d.name === e.responseDto);
    if (!dto && !blank(e.responseDto)) reasons.push(`endpoint '${e.uri ?? ""}' references unknown responseDto`);
  }
  return reasons;
}

/** Причины, которые сервис проверяет только на Publish (полнота картины). */
export function queryPublishReasons(doc) {
  const reasons = [...queryDraftReasons(doc)];
  for (const dto of doc.responseDtos || []) {
    if (!(dto.fields || []).length) reasons.push(`DTO '${dto.name}' has no fields`);
  }
  for (const c of doc.consumers || []) {
    if (blank(c.purpose) || !(c.endpoints || []).length) reasons.push(`consumer '${c.consumer}' requires purpose and endpoints`);
  }
  if (!(doc.endpoints || []).length || !(doc.responseDtos || []).length || !(doc.consumers || []).length) {
    reasons.push("publication requires at least one Consumer, Endpoint and Response DTO");
  }
  for (const e of doc.endpoints || []) {
    const covered = (doc.consumers || []).some((c) => (c.endpoints || []).some((uri) => consumerUriOf(uri) === e.uri));
    if (!covered) reasons.push(`endpoint '${e.uri ?? ""}' has no Consumer`);
  }
  return reasons;
}

/** Что мешает Publish из формы (без вызова команды). Пусто → Publish возможен. */
export function queryPublishBlockers(q) {
  return queryPublishReasons(queryStateToDocument(q));
}

/** Незаконченные строки редактора структуры: сервис их не увидит (мы их не отправляем), но человек должен знать. */
export function queryFormReasons(q) {
  const reasons = [];
  for (const d of q.responseDtos || []) {
    const dtoName = String(d.name ?? "").trim() || "Response DTO";
    for (const f of d._fields ?? []) {
      const name = String(f.name ?? "").trim();
      const source = String(f.sourceColumn ?? "").trim();
      const computed = String(f.computedExpression ?? "").trim();
      if (!name && !source && !computed) continue; // пустая заготовка строки
      if (!name) reasons.push(`field: name is required (${dtoName})`);
      if (!source && !computed) reasons.push(`field '${dtoName}.${name || "?"}' has no MV source`);
    }
  }
  return reasons;
}

/** Что мешает Start/Save из формы (сервис вернул бы 400 общим текстом). */
export function queryDraftBlockers(q) {
  const doc = queryStateToDocument(q);
  return [...validateEndpoints(doc.endpoints), ...queryFormReasons(q), ...queryDraftReasons(doc)];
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
    const { designId, apiVersion, queryApiId, expectedVersion, expectedRevision, expectedSourceFieldsHash, version, status, reason, ...rest } = x;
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
    _apiRevision: r?.revision ?? q._apiRevision ?? null,
    _modelEdition: r?.modelEdition ?? q._modelEdition ?? null,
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
  // ADR-005: на записи только expectedRevision (alias expectedVersion не отправляем)
  const concurrent = { expectedRevision: q._apiRevision ?? q._apiVersion }; // легаси-чтение: состояние без revision
  if (kind === "start") {
    if (!designId) throw new CommandError(0, "Нет designId — выберите контекст во вкладке 0");
    const r = await liveJson("POST", "", { designId, ...doc });
    return fromLiveQuery(r, q, designId);
  }
  if (!id) throw new CommandError(0, "Документ ещё не создан: сначала Start");
  if (kind === "save") {
    const r = await liveJson("POST", `/${encodeURIComponent(id)}/draft`, { ...concurrent, ...doc });
    return fromLiveQuery(r, q);
  }
  const body = kind === "deprecate" ? { ...concurrent, reason } : { ...concurrent };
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
