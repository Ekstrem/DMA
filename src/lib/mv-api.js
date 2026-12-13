/**
 * Materialized Views Canvas (DMA, вкладка 5) — реестр, документ, OpenAPI/Markdown и authoring-команды.
 *
 * Контракт (@AR, единственный источник DTO):
 *   docs/arch/design/materialized-views-canvas/3-command-api.md 0.1 — 5 authoring-команд:
 *     POST /api/v1/materialized-views                       StartMaterializedView
 *     POST /api/v1/materialized-views/{id}/draft             SaveMaterializedViewDraft
 *     POST /api/v1/materialized-views/{id}/publish           PublishMaterializedView
 *     POST /api/v1/materialized-views/{id}/revise            ReviseMaterializedView
 *     POST /api/v1/materialized-views/{id}/deprecate         DeprecateMaterializedView
 *   docs/arch/design/materialized-views-canvas/4-query-api.md 0.1 — реестр (viewsSummary), by-design 0/1 документ с 0..N Views,
 *     by-design/{viewKey} 0/1, {id}, {id}/openapi, {id}/markdown, {id}/versions
 *   docs/arch/schemas/materialized-views.schema.json — enums viewType/projectionAction, forms
 *
 * Отличие от других вкладок: ОДИН документ дизайна = набор Views; identity документа — designId (0..1 на дизайн),
 * identity View внутри документа — viewKey (уникальность designId+viewKey и tableName → 409).
 * Новая View добавляется Save того же документа, не Start. materializedViewId — id документа.
 * Это authoring API для MV-спецификаций, НЕ сами проекции домена.
 *
 * Не выдумываем (паттерн @AR a0b2ea2d): свободный текст из формы → sourceFields; каноническая структура
 * (affected[], queryContract, indexDefinitions) — только после подтверждения пользователем.
 * Три места изолированы — вопрос @AR 3e62f1f0: AFFECTED_MAPPING, PARTIAL_COLUMN_MAPPING, VIEW_KEY_MODE.
 */

import { createCommandEngine, createMockStore, runCommand, CommandError, describeCommandError, fingerprint } from "./command-engine.js";
import { liveOn, liveJson as liveJsonShared } from "./live-transport";

export { CommandError, describeCommandError };

/* ── Enums (схема) — без fallback; unknown → 400 ───────────────── */

export const VIEW_TYPES = ["Основная", "Специализированная", "Append-only", "Агрегированная", "Убывающая"];
export const PROJECTION_ACTIONS = ["INSERT", "UPDATE", "DELETE", "UPSERT"];

/**
 * projections[].affected — вердикт @AR ecebf749 (MV 3-command-api §4 d913238; схема: sourceFields на viewDefinition,
 * у affected снят minItems): правило уходит с affected: [], исходный текст («id, user_id») — в views[].sourceFields.
 * Сплит по запятой запрещён. Publish требует ≥1 affected-колонку в каждом правиле — проверяет сервис.
 */
export const AFFECTED_MAPPING = "sourceFields";

/**
 * columns[] — вердикт @AR ecebf749: в канонические columns[] только строки со всеми четырьмя полями;
 * неполная строка — текстом в views[].sourceFields; пустая отбрасывается.
 */
export const PARTIAL_COLUMN_MAPPING = "partialToSource";

/**
 * viewKey — вердикт @AR ecebf749 (787cbadd): клиент ключ НЕ генерирует — его выводит СЕРВИС (slug из tableName)
 * и возвращает в ответе; клиент показывает read-only. Клиент отправляет viewKey только если он явно подтверждён
 * пользователем (_viewKeyConfirmed); иначе поле не отправляется и берётся из ответа команды / повторного чтения.
 * Невыводимый из tableName ключ → 400 сервиса. После Start ключ не меняется.
 */
export const VIEW_KEY_MODE = "serverGenerated";

/* ── initMV()/emptyView() → API (§4) ───────────────────────────── */

const isBlank = (v) => typeof v !== "string" || v.trim() === "";
const isBlankRow = (row) => !Object.entries(row).some(([k, v]) => !k.startsWith("_") && typeof v === "string" && v.trim() !== "");

/** ViewKey для отправки: только явно подтверждённый пользователем; иначе undefined (сервис выведет slug). */
export function viewKeyToSend(view) {
  if (VIEW_KEY_MODE === "serverGenerated") return view._viewKeyConfirmed && view._viewKey ? view._viewKey : undefined;
  return view._viewKey || undefined;
}

/** viewKey для отображения (read-only): назначенный сервисом (из последнего ответа/чтения) или подтверждённый. */
export function viewKeyOf(view) {
  return view._viewKey || "";
}

const COLUMN_FIELDS = ["column", "dbType", "source", "queryDto"];

/** Структурированный индекс — ТОЛЬКО для явного префикса legacy-нотации (вердикт @AR 3bc1a7dd / fd65000). */
const INDEX_PREFIXES = [["PK:", "PrimaryKey"], ["UNIQUE:", "Unique"]];

/**
 * «PK: id» → { name: PK_<tableName>, kind: PrimaryKey, columns: [...] };
 * «UNIQUE: uq_name: col1, col2» → { name: uq_name, kind: Unique, columns: [...] }.
 * Имя без явного `<name>:` — по примеру схемы @AR: `<ПРЕФИКС>_<tableName>`. Без явного префикса → null (вид не выдумывается).
 */
export function indexDefinitionOf(text, tableName = "") {
  const t = String(text ?? "").trim();
  for (const [prefix, kind] of INDEX_PREFIXES) {
    if (t.toUpperCase().startsWith(prefix)) {
      const rest = t.slice(prefix.length).trim();
      const explicit = rest.match(/^([A-Za-z_][\w]*)\s*:\s*(.+)$/);
      const name = explicit ? explicit[1] : `${prefix.replace(":", "")}_${tableName}`;
      const cols = explicit ? explicit[2] : rest;
      return { name, kind, columns: cols.split(",").map((c) => c.trim()).filter(Boolean) };
    }
  }
  return null;
}

/**
 * View формы → viewDefinition схемы.
 * Legacy-текст (частичные колонки, исходный affected) НЕ уходит per-view: в каноне
 * `$defs.viewDefinition.sourceFields` описано СТРОКОЙ, а DTO ждёт map (`Option<Map<String, Value>>`) —
 * живой прогон дал `400 invalid type: string, expected a map`. Canonical место — ПОЛЕ ДОКУМЕНТА
 * `sourceFields` (объект): туда и складываем, ключи см. `mvSourceFieldsOf`.
 */
export function viewToDefinition(view) {
  const def = {
    ...(viewKeyToSend(view) !== undefined ? { viewKey: viewKeyToSend(view) } : {}), // иначе — сервис выведет slug из tableName
    tableName: view.tableName,
    // Тип не выбран («—») — поле НЕ отправляем: пустая строка не входит в enum viewType и сервис отвечает
    // 400 «unknown variant ``» (найдено живым прогоном 2026-12-10 18:2x). Отсутствие поля сервис объясняет сам.
    ...(isBlank(view.type) ? {} : { type: view.type }),
    queryApi: view.queryApi,
    readModelClass: view.readModelClass,
    columns: [],
    projections: [],
    indexes: (view.indexes || []).map((i) => i.text).filter((t) => t.trim()),
  };
  // Структурированные определения — только для явных префиксов PK:/UNIQUE:; текст остаётся в indexes[].
  // Подтверждённые человеком indexDefinitions (FE-010) имеют приоритет и не теряются при Save.
  const confirmed = Array.isArray(view._indexDefinitions) ? view._indexDefinitions : [];
  const indexDefinitions = confirmed.length ? confirmed : def.indexes.map((t) => indexDefinitionOf(t, view.tableName)).filter(Boolean);
  if (indexDefinitions.length) def.indexDefinitions = indexDefinitions;
  if (view._queryContract) def.queryContract = view._queryContract; // не выдумывается: только если заполнено человеком
  for (const c of view.columns || []) {
    if (isBlankRow(c)) continue;
    if (PARTIAL_COLUMN_MAPPING === "partialToSource" && COLUMN_FIELDS.some((f) => isBlank(c[f]))) continue; // текст → legacyOf
    def.columns.push({ column: c.column, dbType: c.dbType, source: c.source, queryDto: c.queryDto });
  }
  for (const p of view.projections || []) {
    if (isBlankRow(p)) continue;
    const rule = { event: p.event, action: p.action, affected: [] };
    if (AFFECTED_MAPPING !== "sourceFields") {
      rule.affected = String(p.affected).split(",").map((s) => s.trim()).filter(Boolean);
    }
    def.projections.push(rule);
  }
  // Канон и DTO СОГЛАСОВАНЫ (пятый SHA + правка @MRD c465ca6): legacy-текст — viewDefinition.sourceFields
  // СТРОКОЙ. Отправляем как есть; документный sourceFields (объект) остаётся только для чтения старых данных.
  const lines = legacyOfView(view);
  if (lines.length) def.sourceFields = lines.join("\n");
  return def;
}

/** Legacy-текст одной View (частичные колонки и исходный affected) — в том же формате, что читает форма. */
export function legacyOfView(view) {
  const lines = [];
  for (const c of view.columns || []) {
    if (isBlankRow(c)) continue;
    if (PARTIAL_COLUMN_MAPPING === "partialToSource" && COLUMN_FIELDS.some((f) => isBlank(c[f]))) {
      lines.push(`column: ${COLUMN_FIELDS.filter((f) => !isBlank(c[f])).map((f) => `${f}=${c[f]}`).join(", ")}`);
    }
  }
  for (const p of view.projections || []) {
    if (isBlankRow(p)) continue;
    if (AFFECTED_MAPPING === "sourceFields" && !isBlank(p.affected)) {
      lines.push(`projection ${p.event}#${p.action} affected: ${p.affected}`);
    }
  }
  return lines;
}

/**
 * Legacy-текст по всем View — только для СВЕРКИ/отладки; в запрос уходит view-level строка (канон),
 * документный объект не отправляется.
 */
export function mvSourceFieldsOf(mv) {
  const out = {};
  for (const v of mv.views || []) {
    if (isBlank(v.tableName)) continue;
    const lines = legacyOfView(v);
    if (lines.length) out[`view:${v.tableName}`] = lines.join("\n");
  }
  return out;
}

/**
 * Документ из состояния формы. viewKey отправляется только явно подтверждённый (viewKeyToSend);
 * назначенные сервисом ключи приходят из ответа/повторного чтения и хранятся в строках (_viewKey, read-only).
 */
export function mvStateToDocument(mv) {
  return {
    contextName: mv.contextName,
    views: (mv.views || []).filter((v) => !isBlank(v.tableName)).map(viewToDefinition),
  };
}

/** API → initMV(). indexes[] — текст; sourceFields → в соответствующие поля формы (частичные колонки/affected). */
export function detailToMvState(d) {
  const uid = () => Math.random().toString(36).slice(2, 9);
  return {
    _apiId: d.materializedViewId,
    _designId: d.designId,
    _apiRevision: d.revision ?? null,
    _modelEdition: d.modelEdition ?? null,
    _apiVersion: d.version,
    _apiStatus: d.status,
    _storedViews: (d.views || []).map((v) => ({ viewKey: v.viewKey, tableName: v.tableName, type: v.type })), // устойчивые ключи для последующих Save
    contextName: d.contextName ?? "",
    views: (d.views ?? []).map((v) => {
      // legacy-текст читается из ДОКУМЕНТНОГО sourceFields (объект, ключ `view:<tableName>`);
      // строковое поле уровня View поддерживается только для чтения старых документов (в DTO — map)
      const legacyMap = d.sourceFields && typeof d.sourceFields === "object" ? d.sourceFields : {};
      const legacyText = legacyMap[`view:${v.tableName}`] ?? (typeof v.sourceFields === "string" ? v.sourceFields : "");
      const srcLines = String(legacyText || "").split("\n").filter(Boolean);
      const partialColumns = srcLines.filter((l) => l.startsWith("column: ")).map((l) => {
        const parts = l.slice("column: ".length).split(", ").map((kv) => kv.split("="));
        return Object.fromEntries(parts.map(([k, val]) => [k, val]));
      });
      const affectedByEvent = Object.fromEntries(
        srcLines.filter((l) => l.startsWith("projection ")).map((l) => {
          const m = l.match(/^projection (.+?)#(\w+) affected: (.*)$/);
          return m ? [`${m[1]}#${m[2]}`, m[3]] : [null, null];
        })
      );
      return {
        _id: uid(),
        _viewKey: v.viewKey,
        tableName: v.tableName ?? "",
        type: v.type ?? "",
        queryApi: v.queryApi ?? "",
        readModelClass: v.readModelClass ?? "",
        columns: [
          ...(v.columns || []).map((c) => ({ _id: uid(), column: c.column ?? "", dbType: c.dbType ?? "", source: c.source ?? "", queryDto: c.queryDto ?? "" })),
          ...partialColumns.map((c) => ({ _id: uid(), column: c.column ?? "", dbType: c.dbType ?? "", source: c.source ?? "", queryDto: c.queryDto ?? "" })),
        ],
        projections: (v.projections || []).map((p) => ({ _id: uid(), event: p.event ?? "", action: p.action ?? "", affected: affectedByEvent[`${p.event}#${p.action}`] ?? (p.affected || []).join(", ") })),
        indexes: (v.indexes || []).map((t) => ({ _id: uid(), text: t })),
        // Подтверждённые человеком структуры (FE-010 — редактор): сохраняются при roundtrip без потерь,
        // клиент их не выдумывает; Publish MV из DMA без них невозможен
        _queryContract: v.queryContract ?? null,
        _indexDefinitions: v.indexDefinitions ?? [],
      };
    }),
  };
}

/* ── Мок: authoring-команды + read-side ────────────────────────── */

/** Серверная логика (в моке): view_key необязателен во входе — выводится slug из tableName; невыводимый → 400. */
function slugKey(s) {
  return String(s || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/**
 * Нормализация входа на сервере (мок): для View без viewKey —
 * при SaveDraft сохранить ранее назначенный ключ (инвариант «после Start не меняется», match по tableName),
 * иначе вывести slug из tableName. Невыводимый ключ → причина 400 в validateViews.
 *
 * Идентичность существующей View не меняется молча (контракт §3): если во входе SaveDraft нет View
 * с ранее сохранённым viewKey (по tableName) — это rename/удаление идентичности → причина 400.
 */
function normalizeViewKeys(doc, existingDoc = null) {
  for (const v of doc.views || []) {
    if (v.viewKey && String(v.viewKey).trim()) continue;
    const assigned = existingDoc?.views?.find((s) => s.tableName === v.tableName)?.viewKey;
    v.viewKey = assigned || slugKey(v.tableName);
  }
}

function validateViewIdentity(views, existingDoc) {
  if (!existingDoc) return [];
  const reasons = [];
  const incomingKeys = new Set((views || []).map((v) => v.viewKey));
  for (const s of existingDoc.views || []) {
    if (!incomingKeys.has(s.viewKey)) {
      reasons.push(`view '${s.viewKey}' (tableName '${s.tableName}') is missing: viewKey is identity and cannot be renamed/removed silently (separate migration contract required)`);
    }
  }
  return reasons;
}

function validateViews(views) {
  const reasons = [];
  const keys = new Set();
  const tables = new Set();
  for (const v of views || []) {
    if (!v.viewKey || !String(v.viewKey).trim()) reasons.push(`viewKey for tableName '${v.tableName}' is not derivable`);
    if (keys.has(v.viewKey)) reasons.push(`duplicate viewKey '${v.viewKey}' in document`);
    keys.add(v.viewKey);
    if (v.tableName && tables.has(v.tableName)) reasons.push(`duplicate tableName '${v.tableName}' in document`);
    if (v.tableName) tables.add(v.tableName);
    if (v.type && !VIEW_TYPES.includes(v.type)) reasons.push(`views[].type '${v.type}' is unknown`);
    for (const p of v.projections || []) {
      if (p.action && !PROJECTION_ACTIONS.includes(p.action)) reasons.push(`projections[].action '${p.action}' is unknown`);
    }
    // структурированные индексы и queryContract — только явные значения схемы; unknown не подменяется (схема indexDefinition/filterDefinition/sortDefinition)
    for (const i of v.indexDefinitions || []) {
      if (i.kind && !INDEX_KINDS.includes(i.kind)) reasons.push(`indexDefinitions[].kind '${i.kind}' is unknown`);
    }
    const qc = v.queryContract;
    if (qc) {
      for (const f of qc.filters || []) if (f.operator && !FILTER_OPERATORS.includes(f.operator)) reasons.push(`queryContract.filters[].operator '${f.operator}' is unknown`);
      for (const s of qc.sort || []) if (s.direction && !SORT_DIRECTIONS.includes(s.direction)) reasons.push(`queryContract.sort[].direction '${s.direction}' is unknown`);
      if (qc.pagination?.maxPageSize != null && qc.pagination.maxPageSize > 100) reasons.push("queryContract.pagination.maxPageSize must be ≤ 100");
    }
  }
  return reasons;
}

const ENGINE_CFG = {
  noun: "MaterializedView",
  idField: "materializedViewId",
  identityLabel: "designId",
  identityOf: (x) => x.designId,
  idOf: (d) => d.materializedViewId,
  designOf: (d) => ({ designId: d.designId }),
  newId: () => crypto.randomUUID(),
  docOf: (x) => {
    const { designId, materializedViewId, expectedVersion, expectedRevision, expectedSourceFieldsHash, version, status, reason, ...rest } = x;
    return rest;
  },
  fingerprintIgnore: [],
  // Серверная нормализация: viewKey выводится из tableName / сохраняется назначенный (вердикт @AR ecebf749)
  normalize: (doc, existingDoc) => normalizeViewKeys(doc, existingDoc),
  validateStart: (d) => {
    const miss = ["designId", "contextName"].filter((k) => !d[k] || !String(d[k]).trim());
    const reasons = miss.map((k) => `${k} is required at Start`);
    if (!(d.views || []).length) reasons.push("at least one ViewDefinition is required at Start");
    return [...reasons, ...validateViews(d.views)];
  },
  // Draft: идентичность существующих Views не меняется молча (§3) — rename/удаление → 400 (замечание @AR 74dd1bc0)
  validateDraft: (next, existing) => validateViewIdentity(next.views, existing),
  // Publish — полный документ (вердикты @AR 3bc1a7dd, 1c7b88a6 / 85fadfb; test-acceptance §3.5):
  //  1) identity-индекс (PrimaryKey/Unique) для каждой View; 2) queryContract обязателен (без объявленного scope
  //  достаточность индексов недоказуема); 3) каждый filter/sort покрыт indexDefinitions.
  // Draft без этого проходит Start/SaveDraft; legacy-дизайны остаются Draft до заполнения человеком (FE-010).
  validatePublish: (d) => [
    ...validateViews(d.views),
    ...(d.views || []).flatMap((v) => publishReasons(v)),
  ],
};

/** Причины отказа Publish для одной View — по канону «Draft неполный, Publish полный». */
export function publishReasons(v) {
  // viewKey назначает сервис: до Start его ещё нет — в сообщении показываем tableName, а не «undefined»
  const label = v.viewKey || v.tableName || "?";
  const reasons = [];
  const defs = v.indexDefinitions || [];
  if (!defs.some((i) => i.kind === "PrimaryKey" || i.kind === "Unique")) {
    reasons.push(`view '${label}' requires a PK or UNIQUE index to publish`);
  }
  const qc = v.queryContract;
  if (!qc || !qc.filters || !qc.sort || !qc.pagination) {
    reasons.push(`view '${label}' requires queryContract (filters, sort, pagination) to publish: index sufficiency is unprovable without a declared scope`);
    return reasons;
  }
  const indexed = (col) => defs.some((i) => (i.columns || []).includes(col));
  for (const f of qc.filters || []) {
    if (!indexed(f.column)) reasons.push(`view '${label}' filter on '${f.column}' is not covered by any indexDefinition`);
  }
  for (const s of qc.sort || []) {
    if (!indexed(s.column)) reasons.push(`view '${label}' sort by '${s.column}' is not covered by any indexDefinition`);
  }
  return reasons;
}

/**
 * Что мешает Publish из формы (FE-010): publishReasons для того, что уйдёт на сервер, БЕЗ вызова команды.
 * Пусто → Publish возможен. Кнопка Publish показывает недостающее до отправки.
 */
export function publishBlockers(mv) {
  const doc = mvStateToDocument(mv);
  return (doc.views || []).flatMap((v) => publishReasons(v));
}

/* ── Enums формы (FE-010) — из схемы; без fallback ─────────────── */

export const FILTER_OPERATORS = ["Eq", "In", "Range", "Like"];
export const SORT_DIRECTIONS = ["ASC", "DESC"];
export const INDEX_KINDS = ["PrimaryKey", "Unique", "Filter", "Sort", "FilterSort", "Trgm"];

/** Пустой queryContract по схеме: filters/sort/pagination required; значения — только структура, без выдумывания. */
export function emptyQueryContract() {
  return { filters: [], sort: [], pagination: { defaultPageSize: 20, maxPageSize: 100 } };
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

export function resetMockMv(seed = []) {
  store = createMockStore();
  engine = createCommandEngine(ENGINE_CFG, store);
  for (const d of seed) store.docs.set(d.materializedViewId, JSON.parse(JSON.stringify(d)));
}

/* ── Read-side (4-query-api) ───────────────────────────────────── */

function card(d) {
  return {
    materializedViewId: d.materializedViewId,
    designId: d.designId,
    contextName: d.contextName,
    status: d.status,
    version: d.version,
    updatedAt: d.updatedAt ?? "2026-12-09T00:00:00Z",
    viewsSummary: (d.views || []).map((v) => ({ viewKey: v.viewKey, tableName: v.tableName, type: v.type, readModelClass: v.readModelClass })),
  };
}

/** Реестр: фильтры designId/viewKey/status/q; total — полное число документов (§3). */
export function listMaterializedViews(params = {}) {
  const { store } = ensure();
  const q = (params.q || "").toLowerCase();
  const all = [...store.docs.values()].filter(
    (d) =>
      (!params.designId || d.designId === params.designId) &&
      (!params.viewKey || (d.views || []).some((v) => v.viewKey === params.viewKey)) &&
      (!params.status || d.status === params.status) &&
      (!q || d.contextName.toLowerCase().includes(q) || (d.views || []).some((v) => v.tableName.toLowerCase().includes(q)))
  );
  all.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) || a.materializedViewId.localeCompare(b.materializedViewId));
  const page = Number(params.page) || 1;
  const pageSize = Number(params.pageSize) || 20;
  return Promise.resolve({ items: all.slice((page - 1) * pageSize, page * pageSize).map(card), total: all.length, page, pageSize });
}

/** by-design: 0 или 1 документ дизайна (внутри 0..N Views). */
export function listByDesignMv(designId) {
  const { store } = ensure();
  return Promise.resolve([...store.docs.values()].filter((d) => d.designId === designId).map((d) => ({ ...d })));
}

/** by-design/{viewKey}: 0 или 1 документ, содержащий выбранную View. */
export function getByDesignViewKey(designId, viewKey) {
  const { store } = ensure();
  return Promise.resolve([...store.docs.values()].filter((d) => d.designId === designId && (d.views || []).some((v) => v.viewKey === viewKey)).map((d) => ({ ...d })));
}

export function getMaterializedView(id) {
  const { store } = ensure();
  const d = store.docs.get(id);
  return d ? Promise.resolve({ ...d }) : Promise.reject(new CommandError(404, "MaterializedView not found"));
}

/* ── OpenAPI и Markdown: детерминированы из документа (§4) ─────── */

/** MV-спецификация как OpenAPI-подобная схема таблиц (read side); info.version = версия документа. */
export function materializedViewOpenApi(d) {
  const schemas = {};
  for (const v of [...(d.views || [])].sort((a, b) => (a.viewKey || "").localeCompare(b.viewKey || ""))) {
    schemas[v.tableName] = {
      type: "object",
      description: `${v.type} · ${v.readModelClass} · ${v.queryApi}`,
      "x-view-key": v.viewKey,
      properties: Object.fromEntries((v.columns || []).map((c) => [c.column, { type: c.dbType, "x-source": c.source, "x-query-dto": c.queryDto }])),
      "x-projections": (v.projections || []).map((p) => `${p.event}: ${p.action} [${(p.affected || []).join(", ")}]`),
      "x-indexes": v.indexes || [],
    };
  }
  return {
    openapi: "3.1.0",
    info: { title: `${d.contextName} Materialized Views`, version: String(d.version ?? 1) },
    paths: {},
    components: { schemas },
    "x-dtf-status": d.status ?? "Draft",
  };
}

/** Канонический Markdown: те же данные, детерминированно. */
export function materializedViewMarkdown(d) {
  const esc = (s) => String(s ?? "").replace(/\n/g, " ");
  const lines = [`# Materialized Views: ${d.contextName}`, "", `- designId: ${d.designId}`, `- status: ${d.status}`, `- version: ${d.version}`, ""];
  for (const v of [...(d.views || [])].sort((a, b) => (a.viewKey || "").localeCompare(b.viewKey || ""))) {
    lines.push(`## View: ${v.viewKey} (${v.tableName})`, `- type: ${v.type}`, `- queryApi: ${esc(v.queryApi)}`, `- readModel: ${esc(v.readModelClass)}`, "", "### Columns");
    for (const c of v.columns || []) lines.push(`- ${c.column}: ${c.dbType} ← ${esc(c.source)} → ${esc(c.queryDto)}`);
    lines.push("", "### Projections");
    for (const p of v.projections || []) lines.push(`- ${p.event} → ${p.action} [${(p.affected || []).join(", ")}]`);
    lines.push("", "### Indexes");
    for (const i of v.indexes || []) lines.push(`- ${esc(i)}`);
    if (v.sourceFields) lines.push("", "### Unresolved (source)", ...String(v.sourceFields).split("\n").map((l) => `- ${esc(l)}`));
    lines.push("");
  }
  return lines.join("\n") + "\n";
}

/* ── Authoring-команды ─────────────────────────────────────────── */

/**
 * Команда над состоянием формы. Документ один на дизайн (identity designId).
 * Повторный Save → /draft того же materializedViewId; новая View добавляется в документах через Save.
 */

/* -- Live transport MV (FE-005 stage 2) --------------------------------
 * MV-specific: the SERVER derives viewKey from tableName (VIEW_KEY_MODE = "serverGenerated"),
 * so after Start/Save the document is re-read via GET /{id}: keys come from the response,
 * never computed by the client.
 */
const MV_ARTIFACT = "materialized-views";
const liveJson = (method, path, body) => liveJsonShared(MV_ARTIFACT, method, path, body, CommandError);

/** Keep local (non-server) marks of the form when re-reading the document. */
function pickLocal(mv) {
  const out = {};
  for (const k of Object.keys(mv || {})) {
    if (k.startsWith("_") && !["_apiId", "_apiVersion", "_apiStatus", "_apiResult", "_apiReasons"].includes(k)) out[k] = mv[k];
  }
  return out;
}

async function afterLiveMv(r, mv) {
  const id = r?.materializedViewId ?? r?.id ?? mv._apiId;
  let fresh = null;
  if (id) {
    try {
      fresh = await liveJson("GET", `/${encodeURIComponent(id)}`);
    } catch {
      fresh = null; // the document was created; re-read is best-effort
    }
  }
  const src = fresh ?? {};
  const response = { version: r?.version ?? src.version, status: r?.status ?? src.status, result: r?.result ?? "Success", reasons: r?.reasons ?? [] };
  const next = fresh
    ? { ...detailToMvState(fresh), ...pickLocal(mv) }
    : { ...mv, _apiId: id, _apiRevision: response.revision ?? mv._apiRevision ?? null, _modelEdition: response.modelEdition ?? mv._modelEdition ?? null, _apiVersion: response.version, _apiStatus: response.status, _apiResult: response.result, _apiReasons: response.reasons };
  return { response, next };
}

async function liveMvCommand(kind, mv, { designId, reason }) {
  const doc = mvStateToDocument(mv);
  const id = mv._apiId;
  // ADR-005: на записи — только expectedRevision
  const concurrent = { expectedRevision: mv._apiRevision ?? mv._apiVersion }; // легаси-чтение: старые загруженные состояния без revision
  if (kind === "start") {
    if (!designId) throw new CommandError(0, "No designId: select a context on tab 0");
    const r = await liveJson("POST", "", { designId, ...doc });
    const out = await afterLiveMv(r, mv);
    out.next._designId = r?.designId ?? designId;
    return out;
  }
  if (!id) throw new CommandError(0, "Document is not created yet: Start first");
  if (kind === "save") {
    const r = await liveJson("POST", `/${encodeURIComponent(id)}/draft`, { ...concurrent, ...doc });
    return afterLiveMv(r, mv);
  }
  const body = kind === "deprecate" ? { ...concurrent, reason } : { ...concurrent };
  const r = await liveJson("POST", `/${encodeURIComponent(id)}/${kind}`, body);
  return afterLiveMv(r, mv);
}

/** Live read: MV documents of the design (0..N) — to load the selected context on tab 5. */
export async function loadMvByDesignLive(designId) {
  if (!liveOn()) return null;
  const arr = await liveJson("GET", `/by-design/${encodeURIComponent(designId)}`);
  // Contract 4-query-api: by-design returns an ARRAY (0..N). Non-array is an anomaly — do not substitute a foreign doc.
  return Array.isArray(arr) ? arr : [];
}

/**
 * КАТАЛОГ ПРОЕКЦИЙ для экрана «API» (уточнение владельца 2026-12-10: «фронт смотрит на MV, а архитектор
 * выгрузил туда данные гравити»). Фронт НЕ ходит в Gravitee: читает MV-сервис и показывает проекции.
 *
 * Используем только то, что реально отдаёт read-side `by-design/{designId}`: документ (materializedViewId,
 * contextName, status, version) и его Views (viewKey, tableName, type, columns[], projections[]). Ничего не
 * досоздаём: если @AR выгрузит каталог Gateway как Views, он появится здесь теми же полями.
 */
export function mvCatalogOf(docs) {
  return (docs ?? []).map((d) => ({
    id: d.materializedViewId ?? null,
    contextName: d.contextName ?? "",
    status: d.status ?? "",
    version: d.version ?? null,
    views: (d.views ?? []).map((v) => ({
      viewKey: v.viewKey ?? "",
      tableName: v.tableName ?? "",
      type: v.type ?? "",
      columns: (v.columns ?? []).length,
      projections: (v.projections ?? []).length,
      readModelClass: v.readModelClass ?? "",
    })),
  }));
}

/** Сколько всего проекций в каталоге (для метки «проекций: N»). */
export function mvCatalogCount(catalog) {
  return (catalog ?? []).reduce((acc, d) => acc + (d.views?.length ?? 0), 0);
}

export async function executeMvCommand(kind, mv, { designId, writeEnabled = true, reason = "" } = {}) {
  if (liveOn()) return liveMvCommand(kind, mv, { designId, reason });
  const { engine, store } = ensure();
  const doc = mvStateToDocument(mv);
  if (kind === "start" && !designId) throw new CommandError(0, "Нет designId — выберите контекст во вкладке 0");
  const state = { ...mv, __startRequest: designId ? { designId, ...doc } : null, __saveRequest: doc };
  const { next, response } = await runCommand(engine, kind, state, { writeEnabled, reason });
  // Сервер выводит viewKey из tableName (slug) и возвращает: клиент берёт ключи из документа
  // (Response DTO их не содержит → перечитываем; этап 2 — GET /{id}). Ключ показывается read-only.
  const stored = store.docs.get(response[engine.idField]);
  const storedViews = (stored?.views || []).map((v) => ({ viewKey: v.viewKey, tableName: v.tableName, type: v.type }));
  const views = (next.views || []).map((v) => {
    const sv = stored?.views?.find((s) => s.viewKey === v._viewKey) ?? stored?.views?.find((s) => s.tableName === v.tableName);
    if (!sv) return v;
    return {
      ...v,
      _viewKey: sv.viewKey,
      // подтверждённые человеком структуры из документа — чтобы форма знала, что уже заполнено (FE-010)
      _queryContract: sv.queryContract ?? v._queryContract ?? null,
      _indexDefinitions: sv.indexDefinitions ?? v._indexDefinitions ?? [],
    };
  });
  return { next: { ...next, _storedViews: storedViews, views }, response };
}

export async function saveMaterializedView(mv, opts) {
  return executeMvCommand(mv._apiId ? "save" : "start", mv, opts);
}

export function isWriteEnabled(settings) {
  const s = typeof settings === "object" ? settings : { writeEnabled: true };
  return Boolean(s.writeEnabled);
}

export { fingerprint };
