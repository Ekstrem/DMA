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
 * Lifecycle/concurrency реализованы в command-engine.js (общий для пяти канонических документов).
 * Этап 1 (FE-001): транспорт — мок в форме контракта. Этап 2 — живой POST через Gravitee после
 * открытия write-маршрутов @DO (DO-002): переключение заменой транспорта, интерфейс не меняется.
 */

import { createCommandEngine, createMockStore, runCommand, CommandError as EngineError, describeCommandError as engineDescribe } from "./command-engine.js";
import { liveOn, liveJson } from "./live-transport.js";

export { CommandError } from "./command-engine.js";
export const describeCommandError = engineDescribe;

/**
 * ЭТАП 2 (перенос транспорта в live) — найден 2026-12-12 при закрытии FE-021: с FE-002 (6102e33)
 * executeCommand ВСЕГДА шёл в mockEngine — вкладка 1 не умела писать в сервис вообще, а остальные
 * канвасы (agg-api, cmd-api) уже имели ветку `if (liveOn())`. Кнопка «Сохранить черновик» в live
 * рисовала версию из мока, и никто не проверял BCC-запись через UI живьём.
 * Артефакт BCC на краю — `bounded-contexts`; идентификатор в ответе — aggregateId.
 */
const ARTIFACT = "bounded-contexts";

function fromLiveBcc(r, bc, designId) {
  const response = { version: r?.version, status: r?.status, result: r?.result ?? "Success", reasons: r?.reasons ?? [] };
  const next = {
    ...bc,
    _apiId: r?.aggregateId ?? r?.id ?? bc._apiId,
    _designId: r?.designId ?? designId ?? bc._designId,
    _apiRevision: r?.revision ?? bc._apiRevision ?? null,
    _modelEdition: r?.modelEdition ?? bc._modelEdition ?? null,
    _apiVersion: r?.version ?? bc._apiVersion,
    _apiStatus: r?.status ?? bc._apiStatus,
    _apiResult: response.result,
    _apiReasons: response.reasons,
  };
  return { response, next };
}

async function liveBccCommand(kind, bc, { designId, reason }) {
  const doc = bcStateToDocument(bc);
  const id = bc._apiId;
  // ADR-005: на записи — только expectedRevision (alias expectedVersion сервис больше не принимает)
  const concurrent = { expectedRevision: bc._apiRevision ?? bc._apiVersion }; // легаси-чтение: старые загруженные состояния без revision
  if (kind === "start") {
    if (!designId) throw new EngineError(0, "Нет designId — выберите контекст во вкладке 0");
    const r = await liveJson(ARTIFACT, "POST", "", { designId, ...doc }, EngineError);
    return fromLiveBcc(r, bc, designId);
  }
  if (!id) throw new EngineError(0, "Документ ещё не создан: сначала Start");
  if (kind === "save") {
    const r = await liveJson(ARTIFACT, "POST", `/${encodeURIComponent(id)}/draft`, { ...concurrent, ...doc }, EngineError);
    return fromLiveBcc(r, bc);
  }
  const body = kind === "deprecate" ? { ...concurrent, reason } : { ...concurrent };
  const r = await liveJson(ARTIFACT, "POST", `/${encodeURIComponent(id)}/${kind}`, body, EngineError);
  return fromLiveBcc(r, bc);
}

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
  // FE-021: поля владельца (project/subdomain) — аннотации в sourceFields, не каноническая структура.
  // Сервис заменяет map ЦЕЛИКОМ, поэтому исходные ключи (migration.*, sourceText) сохраняются,
  // а поля владельца накладываются сверху; пустое значение = ключ ОТСУТСТВУЕТ (не пустая строка).
  const owner = {};
  if (typeof bc.project === "string" && bc.project.trim()) owner.project = bc.project.trim();
  if (typeof bc.subdomain === "string" && bc.subdomain.trim()) owner.subdomain = bc.subdomain.trim().slice(0, 120);
  const base = bc._sourceFields && typeof bc._sourceFields === "object" ? bc._sourceFields : null;
  const merged = { ...(base ?? {}), ...owner };
  // ключи, которые владелец очистил («—»), удаляются и из унаследованного map
  if (!("project" in owner)) delete merged.project;
  if (!("subdomain" in owner)) delete merged.subdomain;
  const hasOwner = Object.keys(owner).length > 0;
  const hasOther = Object.keys(merged).length > 0;
  if (base !== null || hasOwner) {
    if (hasOther) doc.sourceFields = merged;
    // всё очищено и наследовать нечего → поле отсутствует
  }
  return doc;
}

/* ── Мок-транспорт BCC: движок + конфигурация сервиса ───────────── */

const ENGINE_CFG = {
  noun: "Canvas",
  idField: "aggregateId",
  identityLabel: "designId",
  identityOf: (x) => x.designId,
  idOf: (d) => d.aggregateId,
  designOf: (d) => ({ designId: d.designId }),
  docOf: (x) => {
    const { designId, expectedVersion, expectedRevision, expectedSourceFieldsHash, aggregateId, version, status, reason, sourceFields, ...rest } = x;
    return rest;
  },
  fingerprintIgnore: ["sourceFields"], // rev 0.5: изменение только sourceFields — no-op
};

let engine = null;
let store = null;

/** Сброс мока (тесты). */
export function resetMockCommands(seed = []) {
  store = createMockStore();
  engine = createCommandEngine(ENGINE_CFG, store);
  for (const c of seed) store.docs.set(c.aggregateId ?? c.id, JSON.parse(JSON.stringify(c)));
}
export function mockStore() {
  if (!store) resetMockCommands();
  return store;
}

/* ── Write-режим ───────────────────────────────────────────────── */

/** Write-режим: выключен, пока включён read-only preview (FE-007) или задан флаг write=false. */
export function isWriteEnabled(settings) {
  const s = typeof settings === "object" ? settings : { writeEnabled: true };
  return Boolean(s.writeEnabled);
}

/* ── Публичный API (этап 1: мок; этап 2 подменит executeTransport) ── */

/**
 * Единая точка для UI: выполняет команду и обновляет служебные поля состояния.
 * - повторный Save идёт в /draft (по `_apiId`), не в Start;
 * - expectedRevision — из загруженного документа (`_apiRevision`), не из списка (ADR-005);
 * - retry с тем же X-Correlation-Id не дублирует (корреляция сохраняется в `_pendingCorrelation`).
 */
export async function executeCommand(kind, bc, { designId, writeEnabled = true, reason = "" } = {}) {
  if (kind === "start" && !designId) throw new EngineError(0, "Нет designId — создайте дизайн во вкладке 0");
  // live — ПЕРВЫМ, как в agg-api/cmd-api: в live-режиме вкладка 1 пишет в сервис, мок остаётся для snapshot.
  if (liveOn()) return liveBccCommand(kind, bc, { designId, reason });
  const doc = bcStateToDocument(bc);
  const state = {
    ...bc,
    __startRequest: designId ? { designId, ...doc } : null,
    __saveRequest: { ...doc, expectedRevision: bc._apiRevision },
  };
  return runCommand(mockEngine(), kind, state, { writeEnabled, reason });
}

export async function saveCanvas(bc, opts) {
  return executeCommand(bc._apiId ? "save" : "start", bc, opts);
}

/**
 * FE-021 / @LM 6fc53f98: гейт Save ДО отправки. До шестого SHA @MRD (п.в: SaveDraft применяет diff
 * sourceFields при неизменном canonical) сервис возвращает 200 и НЕ применяет правку полей владельца
 * (project/subdomain) у существующего документа — noop-save. Пользователь решил бы, что сохранилось.
 * Блокируем только: существующий документ И поле владельца действительно изменено.
 * После шестого SHA гейт снимается (условие NOOP_SAVE_FIXED).
 */
const NOOP_SAVE_FIXED = true; // снят живым фактом: check:source-fields-diff → exit 0 (FE-021)

export function bcSaveBlockers(bc) {
  if (NOOP_SAVE_FIXED) return [];
  if (!bc?._apiId) return []; // новый документ: Start применяет sourceFields сразу
  if (!bc?._ownerOriginal) return []; // документ не грузился с сервера — сравнивать не с чем
  const changed = ["project", "subdomain"].filter((k) => String(bc[k] ?? "") !== String(bc._ownerOriginal[k] ?? ""));
  if (changed.length === 0) return [];
  return [
    `Поля владельца (${changed.map((k) => (k === "project" ? "Проект" : "Субдомен")).join(", ")}): сохранение у существующего документа сейчас не применится сервисом (noop-save, шестой SHA в работе). Поле можно задать при создании документа — или дождаться выкатки.`,
  ];
}

function mockEngine() {
  if (!engine) resetMockCommands();
  return engine;
}

/* Прямой доступ к командам мока (тесты, MCP-подобные сценарии) */
export const mockStartCanvas = (request, opts) => mockEngine().start(request, opts);
export const mockSaveCanvasDraft = (id, request, opts) => mockEngine().saveDraft(id, request, opts);
export const createMockCommandStore = () => createMockStore();
