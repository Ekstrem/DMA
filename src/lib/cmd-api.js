/**
 * Command API Canvas (DMA, вкладка 3) — реестр, документ, OpenAPI/Markdown и authoring-команды.
 *
 * Контракт (@AR, единственный источник DTO):
 *   docs/arch/design/command-api-canvas/3-command-api.md 0.1 — 5 authoring-команд:
 *     POST /api/v1/command-apis                       StartCommandApi
 *     POST /api/v1/command-apis/{id}/draft             SaveCommandApiDraft
 *     POST /api/v1/command-apis/{id}/publish           PublishCommandApi
 *     POST /api/v1/command-apis/{id}/revise            ReviseCommandApi
 *     POST /api/v1/command-apis/{id}/deprecate         DeprecateCommandApi
 *   docs/arch/design/command-api-canvas/4-query-api.md 0.1 — реестр, by-design 0..N, by-design/{apiVersion} 0/1,
 *     {id}, {id}/openapi, {id}/markdown, {id}/versions
 *   docs/arch/schemas/command-api.schema.json — формы элементов (method только POST)
 *
 * Идентичность: designId + apiVersion; commandApiId — id документа. Новая major = отдельный документ.
 * Это authoring API для Command API-документа, НЕ доменные endpoints[].
 *
 * Не выдумываем (вердикт @AR fa600e6a): requestDtos[].fields (JSON-like строка) → sourceFields, fields[] не заполняем;
 * DTO-level voCorrelation — в тот же sourceFields; JSON-строка responseDto формы → sourceResponseDto, canonical
 * operationResponseDefinition не подставляется (подстановка result/reasons запрещена).
 * Живой roundtrip (этап 2) — после правки сервиса Command под контракт (@MRD): Draft с sourceResponseDto → 200.
 */

import { createCommandEngine, createMockStore, runCommand, CommandError, describeCommandError, canonicalJson } from "./command-engine.js";
import { liveOn, liveJson as liveJsonShared } from "./live-transport";

export { CommandError, describeCommandError };

/* ── Решения по вердикту @AR fa600e6a (Command 3-command-api §4, 91e601a) ── */

/**
 * voCorrelation на уровне DTO: новое поле НЕ вводится — значение уходит в текст
 * requestDtos[].sourceFields (в составе исходного текста); fields[] не заполняется.
 * После подтверждения полей пользователем корреляция разносится в fields[].voCorrelation.
 */
export const DTO_LEVEL_VO_CORRELATION = "sourceFields";

/**
 * Response DTO — вариант (а): JSON-строка формы передаётся в sourceResponseDto (string, minLength 1);
 * канонический responseDto не заполняется до подтверждения пользователем (подстановка result/reasons запрещена).
 * Draft с только sourceResponseDto допустим; Publish требует разрешённый responseDto — проверяет сервис.
 */
export const RESPONSE_DTO_MAPPING = "source";

/**
 * Канонический шаблон Operation Response (@AR e485458a, examples/command-api.example.json).
 * Это ФИКСИРОВАННЫЙ эскиз типов: значения-литералы, включая reasons как строку "string[]".
 * Клиент предзаполняет шаблон и отправляет дословно — сервис валидирует литералы при Publish.
 * Свободный текст из формы по-прежнему уходит в sourceResponseDto (не смешиваем).
 */
export const CANONICAL_RESPONSE_DTO = Object.freeze({
  aggregateId: "Guid",
  version: "long",
  result: "Success",
  reasons: "string[]",
  isSuccess: true,
});

/* ── initCmd() → API (§4) ──────────────────────────────────────── */

const SEMVER = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/** Пустая строка таблицы игнорируется; служебные `_id` и селекторы с дефолтом (`method`) не считаются. */
const isBlankRow = (row) =>
  !Object.entries(row).some(([k, v]) => !k.startsWith("_") && k !== "method" && typeof v === "string" && v.trim() !== "");

/** SemVer по схеме; пусто → "" (Start отклонит: version обязателен), не выдумываем. */
export function toApiVersion(v) {
  const s = String(v ?? "").trim();
  return s;
}
export function isSemVer(v) {
  return SEMVER.test(String(v ?? ""));
}

export function cmdStateToDocument(cmd) {
  const requestDtos = (cmd.requestDtos || []).filter((d) => !isBlankRow(d)).map((d) => {
    const dto = { name: d.name, fields: [] };
    const src = [];
    if (d.fields?.trim()) src.push(d.fields.trim());
    if (DTO_LEVEL_VO_CORRELATION === "sourceFields" && d.voCorrelation?.trim()) src.push(`voCorrelation: ${d.voCorrelation.trim()}`);
    if (src.length) dto.sourceFields = src.join("\n");
    return dto;
  });

  // Новые поля шестого SHA: форма их не редактирует, но возвращает как есть, чтобы Save из UI
  // не стирал данные миграции. Приоритет: явное значение формы → сохранённое при чтении → не отправлять.
  const uriName = cmd.uriName ?? cmd._preserved?.uriName ?? null;
  const noEndpointsReason = cmd.noEndpointsReason ?? cmd._preserved?.noEndpointsReason ?? null;
  const docSourceFields = cmd._preserved?.sourceFields ?? null;
  return {
    contextName: cmd.contextName,
    apiVersion: toApiVersion(cmd.version),
    endpoints: (cmd.endpoints || []).filter((e) => !isBlankRow(e)).map((e) => ({ method: e.method, uri: e.uri, command: e.command, requestDto: e.requestDto, state: e.state })),
    busEvents: (cmd.busEvents || []).filter((b) => !isBlankRow(b)).map((b) => ({ event: b.event, command: b.command, source: b.source })),
    requestDtos,
    ...(uriName ? { uriName } : {}),
    ...(noEndpointsReason ? { noEndpointsReason } : {}),
    ...(docSourceFields && Object.keys(docSourceFields).length ? { sourceFields: docSourceFields } : {}),
  };
}

/** Неканонические поля документа, которые форма даёт текстом (вне ContentHash). */
function sourceParts(cmd) {
  const parts = {};
  if (cmd.responseDto?.trim()) parts.sourceResponseDto = cmd.responseDto;
  return parts;
}

/** API → initCmd(). */
export function detailToCmdState(d) {
  const uid = () => Math.random().toString(36).slice(2, 9);
  const splitSource = (s) => {
    const text = String(s ?? "");
    const m = text.match(/\n?voCorrelation:\s*(.*)$/);
    return { fields: m ? text.slice(0, m.index).trimEnd() : text, voCorrelation: m ? m[1].trim() : "" };
  };
  return {
    _apiId: d.commandApiId,
    _designId: d.designId,
    _apiVersionKey: d.apiVersion,
    // ADR-005: конкурентность — revision, версия документа — modelEdition. `version` остаётся ТОЛЬКО как
    // признак документа со СТАРОГО стенда (до выкатки): по его наличию клиент выбирает ось запроса.
    _apiRevision: d.revision ?? null,
    _modelEdition: d.modelEdition ?? null,
    _apiVersion: d.version ?? null,
    _apiStatus: d.status,
    contextName: d.contextName ?? "",
    version: d.apiVersion ?? "",
    endpoints: (d.endpoints ?? []).map((e) => ({ _id: uid(), method: e.method ?? "POST", uri: e.uri ?? "", command: e.command ?? "", requestDto: e.requestDto ?? "", state: e.state ?? "" })),
    busEvents: (d.busEvents ?? []).map((b) => ({ _id: uid(), event: b.event ?? "", command: b.command ?? "", source: b.source ?? "" })),
    requestDtos: (d.requestDtos ?? []).map((r) => {
      const { fields, voCorrelation } = splitSource(r.sourceFields);
      const confirmed = Array.isArray(r.fields) && r.fields.length ? r.fields.map((f) => `${f.name}: ${f.type}`).join(", ") : "";
      return { _id: uid(), name: r.name ?? "", fields: confirmed || fields, voCorrelation };
    }),
    responseDto: d.sourceResponseDto ?? "",
    // FE-023: те же поля теперь РЕДАКТИРУЕМЫЕ (канон разрешает правку при Start/Revise), поэтому попадают
    // в форму как значения; _preserved остаётся страховкой переноса для документов, где поле есть,
    // а форма его не отображает (например noEndpointsReason при непустых endpoints — скрыт по канону).
    uriName: d.uriName ?? "",
    noEndpointsReason: d.noEndpointsReason ?? "",
    // FE-021-класс (2026-12-13): после миграции @AR документы несут uriName/noEndpointsReason/документный
    // sourceFields. Форма их не редактирует, но ОБЯЗАНА вернуть при Save — иначе сохранение из UI
    // сотрёт данные миграции (сервис применяет присланный документ). Держим как есть, без fallback.
    _preserved: {
      uriName: d.uriName ?? null,
      noEndpointsReason: d.noEndpointsReason ?? null,
      sourceFields: d.sourceFields ?? null,
    },
  };
}

/* ── Контракт uriName / noEndpointsReason (FE-023, канон 3-command-api §«uriName») ─────── */

/** Slug маршрута: строчные латинские, цифры и дефис, 1..60 символов, первый — не дефис. */
export const URI_NAME_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;

/** Валидация uriName для формы: пусто — допустимо (сервис выведет из contextName), иначе по канону. */
export function uriNameError(value) {
  const v = String(value ?? "").trim();
  if (!v) return ""; // пусто = не задаём slug, сервис возьмёт contextName
  if (!URI_NAME_RE.test(v)) return "slug: только a-z, 0-9 и дефис, 1–60 символов, первый символ не дефис";
  return "";
}

/** Итоговый маршрут по реальным endpoints документа: slug (если задан) или contextName. */
export function previewRoutes(cmd) {
  const slug = String(cmd?.uriName ?? "").trim();
  const ctx = String(cmd?.contextName ?? "").trim();
  const base = slug || ctx.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") || "<context>";
  const major = String(cmd?.version ?? "1").split(".")[0] || "1";
  const endpoints = (cmd?.endpoints ?? []).filter((e) => String(e?.uri ?? "").trim());
  if (!endpoints.length) return [`/api/v${major}/${base}`];
  return endpoints.map((e) => {
    const uri = String(e.uri);
    const m = uri.match(/^\/api\/v(\d+)\/([^/?]+)(.*)$/);
    return m ? `/api/v${m[1]}/${base}${m[3]}` : uri;
  });
}

/**
 * Блокеры ПУБЛИКАЦИИ Command (FE-023, критерий 3): канон требует «≥1 endpoint ИЛИ явная причина».
 * Правило действует только для нового/пустого документа: если endpoints пуст И причины нет — Publish
 * заблокирован с объяснением; причина задана — блокера нет. Правка НЕ блокирует сохранение черновика.
 */
export function commandPublishBlockers(cmd) {
  const endpoints = (cmd?.endpoints ?? []).filter((e) => String(e?.uri ?? "").trim() || String(e?.command ?? "").trim());
  const reason = String(cmd?.noEndpointsReason ?? "").trim();
  const blockers = [];
  if (endpoints.length === 0 && !reason) {
    blockers.push("Публикация невозможна: нет ни одного эндпоинта и не указана причина отсутствия (noEndpointsReason). Заполните эндпоинт или объявите причину.");
  }
  if (endpoints.length === 0 && reason && reason.length < 10) {
    blockers.push("Причина отсутствия эндпоинтов слишком короткая — опишите, почему команд записи нет (не короче 10 символов).");
  }
  const ue = uriNameError(cmd?.uriName);
  if (ue) blockers.push(`uriName невалиден — ${ue}`);
  return blockers;
}

/* ── Мок: authoring-команды + read-side ────────────────────────── */

const ENGINE_CFG = {
  noun: "CommandApi",
  idField: "commandApiId",
  identityLabel: "designId+apiVersion",
  identityOf: (x) => `${x.designId}|${x.apiVersion}`,
  idOf: (d) => d.commandApiId,
  designOf: (d) => ({ designId: d.designId, apiVersion: d.apiVersion }),
  stateKeyOf: { apiVersion: "_apiVersionKey" },
  newId: () => crypto.randomUUID(),
  docOf: (x) => {
    const { designId, apiVersion, commandApiId, expectedVersion, version, status, reason, ...rest } = x;
    return rest;
  },
  fingerprintIgnore: ["sourceResponseDto"],
  validateStart: (r) => {
    const miss = ["designId", "contextName", "apiVersion"].filter((k) => !r[k] || !String(r[k]).trim());
    const reasons = miss.map((k) => `${k} is required at Start`);
    if (r.apiVersion && !isSemVer(r.apiVersion)) reasons.push("apiVersion must be SemVer");
    reasons.push(...validateEndpoints(r.endpoints));
    return reasons;
  },
  validatePublish: (d) => validateEndpoints(d.endpoints),
};

/** Только POST; PUT/DELETE → 400 (§4, §9). Неизвестный method не подменяется. */
function validateEndpoints(endpoints) {
  const reasons = [];
  for (const e of endpoints || []) {
    if (e.method !== "POST") reasons.push(`endpoints[].method '${e.method}' is not allowed: only POST`);
  }
  return reasons;
}

let store = null;
let engine = null;
function ensure() {
  if (!store) {
    store = createMockStore();
    engine = createCommandEngine(ENGINE_CFG, store);
  }
  return { store, engine };
}

export function resetMockCmd(seed = []) {
  store = createMockStore();
  engine = createCommandEngine(ENGINE_CFG, store);
  for (const d of seed) store.docs.set(d.commandApiId, JSON.parse(JSON.stringify(d)));
}

/* ── Read-side (4-query-api) ───────────────────────────────────── */

function card(d) {
  return {
    commandApiId: d.commandApiId,
    designId: d.designId,
    contextName: d.contextName,
    apiVersion: d.apiVersion,
    status: d.status,
    version: d.version,
    updatedAt: d.updatedAt ?? "2026-12-09T00:00:00Z",
  };
}

/** Реестр: фильтры designId/apiVersion/status/q; total — полный (§3). */
export function listCommandApis(params = {}) {
  const { store } = ensure();
  const q = (params.q || "").toLowerCase();
  const all = [...store.docs.values()].filter(
    (d) =>
      (!params.designId || d.designId === params.designId) &&
      (!params.apiVersion || d.apiVersion === params.apiVersion) &&
      (!params.status || d.status === params.status) &&
      (!q || d.contextName.toLowerCase().includes(q))
  );
  all.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) || a.commandApiId.localeCompare(b.commandApiId));
  const page = Number(params.page) || 1;
  const pageSize = Number(params.pageSize) || 20;
  return Promise.resolve({ items: all.slice((page - 1) * pageSize, page * pageSize).map(card), total: all.length, page, pageSize });
}

/** by-design: 0..N версий дизайна. */
export function listCommandApisByDesign(designId) {
  const { store } = ensure();
  return Promise.resolve([...store.docs.values()].filter((d) => d.designId === designId).map((d) => ({ ...d })));
}

/** by-design/{apiVersion}: 0 или 1. */
export function getCommandApiByDesignVersion(designId, apiVersion) {
  const { store } = ensure();
  return Promise.resolve([...store.docs.values()].filter((d) => d.designId === designId && d.apiVersion === apiVersion).map((d) => ({ ...d })));
}

export function getCommandApi(id) {
  const { store } = ensure();
  const d = store.docs.get(id);
  return d ? Promise.resolve({ ...d }) : Promise.reject(new CommandError(404, "CommandApi not found"));
}

/* ── OpenAPI и Markdown: детерминированы из документа (§4) ─────── */

function responseSchemaOf(d) {
  // Canonical Operation Response из документа, если он подтверждён; иначе — из sourceResponseDto не выводится (не выдумываем).
  if (d.responseDto && typeof d.responseDto === "object") return d.responseDto;
  return { type: "object", description: "Operation Response (unresolved: подтверждается в форме)" };
}

/** OpenAPI 3.1 из документа: info.version = apiVersion; только POST; сортировка стабильна. */
export function commandApiOpenApi(d) {
  const paths = {};
  for (const e of [...(d.endpoints || [])].sort((a, b) => a.uri.localeCompare(b.uri))) {
    paths[e.uri] = {
      post: {
        operationId: e.command,
        summary: `${e.command} — ${e.state}`,
        tags: [d.contextName],
        requestBody: { required: true, content: { "application/json": { schema: { $ref: `#/components/schemas/${e.requestDto}` } } } },
        responses: { "200": { description: "Operation Response", content: { "application/json": { schema: responseSchemaOf(d) } } } },
      },
    };
  }
  const schemas = {};
  for (const r of [...(d.requestDtos || [])].sort((a, b) => a.name.localeCompare(b.name))) {
    schemas[r.name] = { type: "object", properties: Object.fromEntries((r.fields || []).map((f) => [f.name, { type: f.type }])), required: (r.fields || []).filter((f) => f.required).map((f) => f.name) };
    if (r.sourceFields) schemas[r.name].description = `Unresolved source fields: ${r.sourceFields}`;
  }
  const status = d.status ?? "Draft";
  return {
    openapi: "3.1.0",
    // info одинаков для Draft/Published — статус документа помечается только в x-dtf-status (4-query-api §4)
    info: { title: `${d.contextName} Command API`, version: d.apiVersion },
    paths,
    components: { schemas },
    "x-dtf-status": status,
  };
}

/** Канонический Markdown: те же данные, детерминированно. */
export function commandApiMarkdown(d) {
  const esc = (s) => String(s ?? "").replace(/\n/g, " ");
  const lines = [`# Command API: ${d.contextName} ${d.apiVersion}`, "", `- designId: ${d.designId}`, `- apiVersion: ${d.apiVersion}`, `- status: ${d.status}`, `- version: ${d.version}`, "", "## Endpoints"];
  for (const e of [...(d.endpoints || [])].sort((a, b) => a.uri.localeCompare(b.uri))) lines.push(`- ${e.method} ${e.uri} → ${e.command} (${e.requestDto}) — state: ${esc(e.state)}`);
  lines.push("", "## Bus Events");
  for (const b of d.busEvents || []) lines.push(`- ${b.event} → ${b.command} from ${esc(b.source)}`);
  lines.push("", "## Request DTOs");
  for (const r of [...(d.requestDtos || [])].sort((a, b) => a.name.localeCompare(b.name))) {
    lines.push(`- ${r.name}`);
    for (const f of r.fields || []) lines.push(`  - ${f.name}: ${f.type}${f.required ? " (required)" : ""} ← ${f.source}${f.voCorrelation ? ` [${f.voCorrelation}]` : ""}`);
    if (r.sourceFields) lines.push(`  - unresolved: ${esc(r.sourceFields)}`);
  }
  return lines.join("\n") + "\n";
}

/* ── Authoring-команды ─────────────────────────────────────────── */

/**
 * Команда над состоянием формы. apiVersion — из поля `version` (SemVer). Повторный Save → /draft того же commandApiId.
 * Новая major = новый документ: Start с другой apiVersion.
 */

/* -- Live transport Command API (FE-003 stage 2) ----------------------
 * Written against the DTO (command-api-internal-contracts/src/dto.rs), not the Gravitee spec:
 * the published spec is stale until @DO re-imports it after the 4th mrd:-SHA (@AR 5e9e5692).
 * Identity: designId + apiVersion; document id: commandApiId.
 */
const CMD_ARTIFACT = "command-apis";
const liveJson = (method, path, body) => liveJsonShared(CMD_ARTIFACT, method, path, body, CommandError);

function fromLiveCmd(r, cmd, designId) {
  const response = { version: r?.version, status: r?.status, result: r?.result ?? "Success", reasons: r?.reasons ?? [] };
  const next = {
    ...cmd,
    _apiId: r?.commandApiId ?? cmd._apiId,
    _designId: r?.designId ?? designId ?? cmd._designId,
    // ADR-005: держим обе оси раздельно — revision для конкурентности, modelEdition для отображения.
    _apiRevision: r?.revision ?? cmd._apiRevision ?? null,
    _modelEdition: r?.modelEdition ?? cmd._modelEdition ?? null,
    _apiVersion: r?.version ?? cmd._apiVersion,
    _apiStatus: r?.status ?? cmd._apiStatus,
    _apiResult: response.result,
    _apiReasons: response.reasons,
  };
  return { response, next };
}

async function liveCmdCommand(kind, cmd, { designId, reason }) {
  const doc = cmdStateToDocument(cmd);
  const extra = sourceParts(cmd); // sourceResponseDto: свободный текст формы
  // canonical-шаблон предзаполняется: без него Publish отклоняется валидацией литералов
  const responseDto = cmd.responseDtoCanonical ?? CANONICAL_RESPONSE_DTO;
  const id = cmd._apiId;
  // ADR-005: ось конкурентности — expectedRevision. Старый стенд (до выкатки) её не знает и отвергает
  // незнакомое поле, поэтому для документа БЕЗ revision отправляем прежний expectedVersion.
  // Это переходный выбор по ФАКТУ ответа, а не «алиас»: после выкатки ветка expectedVersion не используется.
  const concurrent = cmd._apiRevision != null ? { expectedRevision: cmd._apiRevision } : { expectedVersion: cmd._apiVersion };
  if (kind === "start") {
    if (!designId) throw new CommandError(0, "Нет designId — выберите контекст во вкладке 0");
    const r = await liveJson("POST", "", { designId, ...doc, ...extra, responseDto });
    return fromLiveCmd(r, cmd, designId);
  }
  if (!id) throw new CommandError(0, "Документ ещё не создан: сначала Start");
  if (kind === "save") {
    const r = await liveJson("POST", `/${encodeURIComponent(id)}/draft`, { ...concurrent, ...doc, ...extra, responseDto });
    return fromLiveCmd(r, cmd);
  }
  const body = kind === "deprecate" ? { ...concurrent, reason } : { ...concurrent };
  const r = await liveJson("POST", `/${encodeURIComponent(id)}/${kind}`, body);
  return fromLiveCmd(r, cmd);
}

/** Live read: Command API documents of the design (0..N) — canonical by-design path only. */
export async function loadCmdByDesignLive(designId) {
  if (!liveOn()) return null;
  const arr = await liveJson("GET", `/by-design/${encodeURIComponent(designId)}`);
  return Array.isArray(arr) ? arr : [];
}

export async function executeCmdCommand(kind, cmd, { designId, writeEnabled = true, reason = "" } = {}) {
  if (liveOn()) return liveCmdCommand(kind, cmd, { designId, reason });
  const { engine } = ensure();
  const doc = { ...cmdStateToDocument(cmd), ...sourceParts(cmd) };
  if (kind === "start" && !designId) throw new CommandError(0, "Нет designId — выберите контекст во вкладке 0");
  const state = {
    ...cmd,
    __startRequest: designId ? { designId, ...doc } : null,
    __saveRequest: doc,
  };
  return runCommand(engine, kind, state, { writeEnabled, reason });
}

export async function saveCommandApi(cmd, opts) {
  return executeCmdCommand(cmd._apiId ? "save" : "start", cmd, opts);
}

export function isWriteEnabled(settings) {
  const s = typeof settings === "object" ? settings : { writeEnabled: true };
  return Boolean(s.writeEnabled);
}

export { canonicalJson };
