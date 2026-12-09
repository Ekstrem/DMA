/**
 * Команды изменения BCC (DMA, вкладка 1) — единая точка контракта write-части.
 *
 * Контракт (@AR, единственный источник DTO): docs/arch/design/bounded-context-canvas/3-command-api.md rev 0.5
 *   POST /api/v1/bounded-contexts                      StartCanvas       StartCanvasRequest  → 200 Draft v1
 *   POST /api/v1/bounded-contexts/{id}/draft           SaveCanvasDraft   SaveCanvasDraftReq  → 200 | no-op 200
 *   POST /api/v1/bounded-contexts/{id}/publish         PublishCanvas      VersionRequest      → 200 Published
 *   POST /api/v1/bounded-contexts/{id}/revise          ReviseCanvas       VersionRequest      → 200 Draft
 *   POST /api/v1/bounded-contexts/{id}/deprecate       DeprecateCanvas    DeprecateRequest    → 200 Deprecated
 * Маппинг initBC() ↔ API — только по таблице §4; без подстановок enum (unknown → ошибка сервера 400).
 * `sourceFields` (rev 0.5) — необязательный объект, принимается Start/SaveDraft, не входит в ContentHash.
 *
 * Этап 1 (FE-001): источник — мок в форме контракта (state machine Draft→Published→Deprecated,
 * expectedVersion → 409, no-op, correlation idempotency). Живой транспорт — этап 2, после
 * открытия write-маршрутов @DO (DO-002): переключение заменой транспорта, интерфейс не меняется.
 * Пока включён read-only preview — write недоступен (isWriteEnabled() === false), UI это показывает.
 */

/* ── Enum maps (3-command-api §4) — без fallback ───────────────── */

const CLASSIFICATION_MAP = { core: "Core", supporting: "Supporting", generic: "Generic" };
const ROLE_MAP = { execution: "Execution", gateway: "Gateway", analysis: "Analysis" };
const INTEGRATION_MAP = {
  SharedKernel: "SharedKernel",
  Partners: "Partnership",
  ClientSuppliers: "CustomerSupplier",
  Conformist: "Conformist",
  AntiCorruptionLayer: "AnticorruptionLayer",
  OpenHostService: "OpenHostService",
  PublishedLanguage: "PublishedLanguage",
  SeparateWays: "SeparateWays",
};

/** Полностью пустая строка таблицы игнорируется (§4). Служебные `_id` в расчёт не берутся. */
const isBlankRow = (row) =>
  !Object.entries(row).some(([k, v]) => !k.startsWith("_") && typeof v === "string" && v.trim() !== "");

/** Неизвестное значение НЕ подменяется default — уходит как есть, сервер отвечает 400. */
const mapOrSelf = (map, v) => map[v] ?? v;

/**
 * initBC() → документ API (StartCanvasRequest без designId; SaveCanvasDraftRequest без designId и expectedVersion).
 * Служебные поля `_id/_api*` не отправляются.
 */
export function bcStateToDocument(bc) {
  const doc = {
    name: bc.name,
    purpose: bc.purpose,
    classification: mapOrSelf(CLASSIFICATION_MAP, bc.classification),
    role: mapOrSelf(ROLE_MAP, bc.role),
    inbound: (bc.inbound || []).filter((r) => !isBlankRow(r)).map((r) => ({ who: r.who, what: r.what, format: r.format })),
    outbound: (bc.outbound || []).filter((r) => !isBlankRow(r)).map((r) => ({ whom: r.whom, what: r.what, format: r.format })),
    language: (bc.language || []).filter((t) => !isBlankRow(t)).map((t) => ({ term: t.term, definition: t.definition })),
    decisions: (bc.decisions || []).filter((d) => !isBlankRow(d)).map((d) => ({ text: d.text })),
    assumptions: (bc.assumptions || []).filter((a) => !isBlankRow(a)).map((a) => ({ text: a.text })),
    relationships: (bc.dependencies || [])
      .filter((d) => !isBlankRow(d))
      .map((d) => ({ targetContext: d.context, pattern: mapOrSelf(INTEGRATION_MAP, d.type) })),
  };
  // rev 0.5: sourceFields необязателен; null/undefined — не отправляем
  if (bc._sourceFields != null) doc.sourceFields = bc._sourceFields;
  return doc;
}

/* ── Ошибка команды с кодом (400/401/403/404/409/5xx различаются по смыслу) ── */

export class CommandError extends Error {
  constructor(status, message, { reasons = [], correlationId = null } = {}) {
    super(message);
    this.status = status;
    this.reasons = reasons;
    this.correlationId = correlationId;
  }
}

/** Человекочитаемое объяснение кода для UI. */
export function describeCommandError(e) {
  switch (e.status) {
    case 409: return "Конфликт версии или повтор с другим содержимым — перезагрузите документ и повторите";
    case 404: return "Канвас не найден на сервере";
    case 403: return "Нет прав на эту операцию";
    case 401: return "Требуется аутентификация";
    case 400: return `Отклонено инвариантом: ${e.reasons?.length ? e.reasons.join("; ") : e.message}`;
    case 0: return "Сеть недоступна";
    default: return e.status >= 500 ? `Ошибка сервера (HTTP ${e.status})` : `HTTP ${e.status}: ${e.message}`;
  }
}

/* ── Генерация UUID (crypto.randomUUID в браузере; в тестах — замокан) ── */

export function newCorrelationId() {
  return crypto.randomUUID();
}

/* ═══════════════════════════════════════════════════════════════════
   Этап 1: мок-транспорт в форме контракта (state machine + concurrency)
   ═══════════════════════════════════════════════════════════════════ */

function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

/** ContentHash-подобное сравнение: sourceFields не входит (rev 0.5). */
function contentFingerprint(doc) {
  const { sourceFields, ...rest } = doc;
  return canonicalJson(rest);
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

/** Мок-хранилище: один агрегат на designId; correlation → результат для exact retry. */
export function createMockCommandStore(seed = []) {
  const canvases = new Map(); // id → { id, designId, doc, version, status, reason, history[] }
  const correlations = new Map(); // correlationId → { key, response }
  for (const c of seed) canvases.set(c.id, clone(c));
  return { canvases, correlations };
}

let defaultStore = null;
function store() {
  if (!defaultStore) defaultStore = createMockCommandStore();
  return defaultStore;
}

/** Сброс мока (тесты). */
export function resetMockCommands(seed = []) {
  defaultStore = createMockCommandStore(seed);
}

function ok(c, extra = {}) {
  return {
    aggregateId: c.id,
    designId: c.designId,
    version: c.version,
    status: c.status,
    result: "Success",
    reasons: [],
    isSuccess: true,
    ...extra,
  };
}

function versionConflict(c) {
  return new CommandError(409, "ExpectedVersion conflict", { correlationId: c?.id });
}

function withCorrelation(correlationId, key, produce) {
  const s = store();
  if (correlationId) {
    const prev = s.correlations.get(correlationId);
    if (prev) {
      if (prev.key !== key) throw new CommandError(409, "Correlation token reused with a different payload");
      return clone(prev.response); // exact retry: тот же результат, нового события нет
    }
  }
  const response = produce();
  if (correlationId) s.correlations.set(correlationId, { key, response: clone(response) });
  return response;
}

/* ── Пять команд ───────────────────────────────────────────────── */

/** StartCanvas: новый агрегат; duplicate designId → 409. */
export function mockStartCanvas(request, { correlationId = null } = {}) {
  return withCorrelation(correlationId, `start:${request.designId}:${canonicalJson(request)}`, () => {
    const s = store();
    for (const c of s.canvases.values()) {
      if (c.designId === request.designId) throw new CommandError(409, "Duplicate designId", { correlationId });
    }
    const { designId, ...doc } = request;
    const c = { id: designId, designId, doc, version: 1, status: "Draft", reason: null, history: [] };
    s.canvases.set(c.id, c);
    return ok(c);
  });
}

/** SaveCanvasDraft: только Draft; stale expectedVersion → 409 (проверяется до no-op); no-op → 200 без новой версии. */
export function mockSaveCanvasDraft(id, request, { correlationId = null } = {}) {
  return withCorrelation(correlationId, `save:${id}:${request.expectedVersion}:${canonicalJson(request)}`, () => {
    const c = store().canvases.get(id);
    if (!c) throw new CommandError(404, "Canvas not found");
    if (request.expectedVersion !== c.version) throw versionConflict(c);
    if (c.status !== "Draft") throw new CommandError(400, `SaveCanvasDraft is not allowed in ${c.status}`);
    const { expectedVersion, ...doc } = request;
    if (contentFingerprint(doc) === contentFingerprint(c.doc)) return ok(c); // no-op
    c.doc = doc;
    c.version += 1;
    return ok(c);
  });
}

function versionCommand(kind, id, request, allowedFrom, toStatus, extra = {}) {
  const c = store().canvases.get(id);
  if (!c) throw new CommandError(404, "Canvas not found");
  if (request.expectedVersion !== c.version) throw versionConflict(c);
  if (!allowedFrom.includes(c.status)) throw new CommandError(400, `${kind} is not allowed in ${c.status}`);
  c.version += 1;
  c.status = toStatus;
  Object.assign(c, extra);
  return ok(c);
}

/** PublishCanvas: Draft → Published. */
export function mockPublishCanvas(id, request, { correlationId = null } = {}) {
  return withCorrelation(correlationId, `publish:${id}:${request.expectedVersion}`, () =>
    versionCommand("PublishCanvas", id, request, ["Draft"], "Published"));
}

/** ReviseCanvas: Published → Draft. Из Deprecated запрещено (терминален). */
export function mockReviseCanvas(id, request, { correlationId = null } = {}) {
  return withCorrelation(correlationId, `revise:${id}:${request.expectedVersion}`, () =>
    versionCommand("ReviseCanvas", id, request, ["Published"], "Draft"));
}

/** DeprecateCanvas: Draft|Published → Deprecated; reason сохраняется. */
export function mockDeprecateCanvas(id, request, { correlationId = null } = {}) {
  return withCorrelation(correlationId, `deprecate:${id}:${request.expectedVersion}:${request.reason ?? ""}`, () =>
    versionCommand("DeprecateCanvas", id, request, ["Draft", "Published"], "Deprecated", { reason: request.reason ?? null }));
}

/* ═══════════════════════════════════════════════════════════════════
   Публичный API: этап 1 → мок; этап 2 → живой POST через Gravitee
   ═══════════════════════════════════════════════════════════════════ */

/** Write-режим: выключен, пока включён read-only preview (FE-007) или задан флаг write=false. */
export function isWriteEnabled(settings) {
  const s = typeof settings === "object" ? settings : { writeEnabled: true };
  return Boolean(s.writeEnabled);
}

/**
 * Единая точка для UI: выполняет команду и обновляет служебные поля состояния.
 * - повторный Save идёт в /draft (по `_apiId`), не в Start;
 * - expectedVersion — из загруженного документа (`_apiVersion`), не из списка;
 * - retry с тем же X-Correlation-Id не дублирует (корреляция сохраняется в состоянии на время повтора).
 */
export async function executeCommand(kind, bc, { designId, writeEnabled = true, reason = "" } = {}) {
  if (!isWriteEnabled({ writeEnabled })) {
    throw new CommandError(0, "Write недоступен: включён read-only preview");
  }
  const correlationId = bc._pendingCorrelation || newCorrelationId();
  let response;
  const isStart = kind === "start";
  if (isStart) {
    if (!designId) throw new CommandError(0, "Нет designId — создайте дизайн во вкладке 0");
    response = mockStartCanvas({ designId, ...bcStateToDocument(bc) }, { correlationId });
  } else {
    if (!bc._apiId) throw new CommandError(0, "Канвас ещё не создан на сервере — сначала Start");
    const expectedVersion = bc._apiVersion;
    if (expectedVersion === undefined || expectedVersion === null) throw new CommandError(0, "Нет version загруженного документа");
    const id = bc._apiId;
    switch (kind) {
      case "save": response = mockSaveCanvasDraft(id, { ...bcStateToDocument(bc), expectedVersion }, { correlationId }); break;
      case "publish": response = mockPublishCanvas(id, { expectedVersion }, { correlationId }); break;
      case "revise": response = mockReviseCanvas(id, { expectedVersion }, { correlationId }); break;
      case "deprecate": response = mockDeprecateCanvas(id, { expectedVersion, reason }, { correlationId }); break;
      default: throw new CommandError(0, `Неизвестная команда ${kind}`);
    }
  }
  // Обновляем служебные поля из Response DTO (§5)
  const next = {
    ...bc,
    _apiId: response.aggregateId,
    _designId: response.designId,
    _apiVersion: response.version,
    _apiStatus: response.status,
    _apiResult: response.result,
    _apiReasons: response.reasons || [],
    _pendingCorrelation: null,
  };
  return { next, response };
}

/** Сохранить: Start для нового дизайна, иначе SaveDraft. Решение принимает UI по `_apiId`. */
export async function saveCanvas(bc, opts) {
  return executeCommand(bc._apiId ? "save" : "start", bc, opts);
}
