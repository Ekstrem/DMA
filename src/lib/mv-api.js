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

export { CommandError, describeCommandError };

/* ── Enums (схема) — без fallback; unknown → 400 ───────────────── */

export const VIEW_TYPES = ["Основная", "Специализированная", "Append-only", "Агрегированная", "Убывающая"];
export const PROJECTION_ACTIONS = ["INSERT", "UPDATE", "DELETE", "UPSERT"];

/* ── Изолированные решения (вопрос @AR 3e62f1f0) ──────────────── */

/**
 * projections[].affected: 'sourceFields' — свободный текст («col1, col2») → в sourceFields уровня View;
 * affected не заполняем (схема: minItems 1; сплит по запятой запрещён). До вердикта — вопрос @AR.
 */
export const AFFECTED_MAPPING = "sourceFields";

/**
 * columns[]: 'partialToSource' — частично заполненная строка колонки → в sourceFields уровня View;
 * canonical columnDefinition только для полных строк (все 4 поля). Пустая строка игнорируется.
 */
export const PARTIAL_COLUMN_MAPPING = "partialToSource";

/**
 * viewKey: 'slugFromTableName' — генерируется из tableName при первом сохранении и хранится в строке (_viewKey);
 * пользователь может переименовать. Не «данные» — служебный ключ, как designId. До вердикта — вопрос @AR.
 */
export const VIEW_KEY_MODE = "slugFromTableName";

/* ── initMV()/emptyView() → API (§4) ───────────────────────────── */

const isBlank = (v) => typeof v !== "string" || v.trim() === "";
const isBlankRow = (row) => !Object.entries(row).some(([k, v]) => !k.startsWith("_") && typeof v === "string" && v.trim() !== "");

export function slugKey(s) {
  return String(s || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

/** Ключ View: явный _viewKey (подтверждён пользователем), иначе slug(tableName). */
export function viewKeyOf(view) {
  if (VIEW_KEY_MODE === "slugFromTableName") return view._viewKey || slugKey(view.tableName);
  return view._viewKey || "";
}

const COLUMN_FIELDS = ["column", "dbType", "source", "queryDto"];

/** View формы → viewDefinition схемы; свободный/частичный текст → sourceFields (вне canonical). */
export function viewToDefinition(view) {
  const def = {
    viewKey: viewKeyOf(view),
    tableName: view.tableName,
    type: view.type,
    queryApi: view.queryApi,
    readModelClass: view.readModelClass,
    columns: [],
    projections: [],
    indexes: (view.indexes || []).map((i) => i.text).filter((t) => t.trim()),
  };
  const source = [];
  for (const c of view.columns || []) {
    if (isBlankRow(c)) continue;
    if (PARTIAL_COLUMN_MAPPING === "partialToSource" && COLUMN_FIELDS.some((f) => isBlank(c[f]))) {
      source.push(`column: ${COLUMN_FIELDS.filter((f) => !isBlank(c[f])).map((f) => `${f}=${c[f]}`).join(", ")}`);
      continue;
    }
    def.columns.push({ column: c.column, dbType: c.dbType, source: c.source, queryDto: c.queryDto });
  }
  for (const p of view.projections || []) {
    if (isBlankRow(p)) continue;
    const rule = { event: p.event, action: p.action, affected: [] };
    if (AFFECTED_MAPPING === "sourceFields") {
      if (!isBlank(p.affected)) source.push(`projection ${p.event}#${p.action} affected: ${p.affected}`);
    } else {
      rule.affected = String(p.affected).split(",").map((s) => s.trim()).filter(Boolean);
    }
    def.projections.push(rule);
  }
  if (source.length) def.sourceFields = source.join("\n");
  return def;
}

/**
 * Документ из состояния формы. Для существующего документа `_storedViews` (последний ответ сервера)
 * даёт устойчивые viewKey: переименование tableName не меняет key молча (контракт §3 SaveDraft).
 */
export function mvStateToDocument(mv) {
  const stored = new Map((mv._storedViews || []).map((v) => [v.tableName, v.viewKey]));
  const byKey = new Map((mv._storedViews || []).map((v) => [v.viewKey, v]));
  return {
    contextName: mv.contextName,
    views: (mv.views || [])
      .filter((v) => !isBlank(v.tableName))
      .map((v) => {
        const view = { ...v };
        // Устойчивый key: явный _viewKey → key сохранённой View с этим tableName → slug
        if (!view._viewKey) {
          const fromTable = stored.get(view.tableName);
          if (fromTable && byKey.get(fromTable)?.type === view.type) view._viewKey = fromTable;
        }
        return viewToDefinition(view);
      }),
  };
}

/** API → initMV(). indexes[] — текст; sourceFields → в соответствующие поля формы (частичные колонки/affected). */
export function detailToMvState(d) {
  const uid = () => Math.random().toString(36).slice(2, 9);
  return {
    _apiId: d.materializedViewId,
    _designId: d.designId,
    _apiVersion: d.version,
    _apiStatus: d.status,
    _storedViews: (d.views || []).map((v) => ({ viewKey: v.viewKey, tableName: v.tableName, type: v.type })), // устойчивые ключи для последующих Save
    contextName: d.contextName ?? "",
    views: (d.views ?? []).map((v) => {
      const srcLines = String(v.sourceFields || "").split("\n").filter(Boolean); // sourceFields — уровня View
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
      };
    }),
  };
}

/* ── Мок: authoring-команды + read-side ────────────────────────── */

function validateViews(views, { atStart }) {
  const reasons = [];
  const keys = new Set();
  const tables = new Set();
  for (const v of views || []) {
    if (!v.viewKey || !String(v.viewKey).trim()) reasons.push("views[].viewKey is required");
    if (keys.has(v.viewKey)) reasons.push(`duplicate viewKey '${v.viewKey}' in document`);
    keys.add(v.viewKey);
    if (v.tableName && tables.has(v.tableName)) reasons.push(`duplicate tableName '${v.tableName}' in document`);
    if (v.tableName) tables.add(v.tableName);
    if (v.type && !VIEW_TYPES.includes(v.type)) reasons.push(`views[].type '${v.type}' is unknown`);
    for (const p of v.projections || []) {
      if (p.action && !PROJECTION_ACTIONS.includes(p.action)) reasons.push(`projections[].action '${p.action}' is unknown`);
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
    const { designId, materializedViewId, expectedVersion, version, status, reason, ...rest } = x;
    return rest;
  },
  fingerprintIgnore: [],
  validateStart: (r) => {
    const miss = ["designId", "contextName"].filter((k) => !r[k] || !String(r[k]).trim());
    const reasons = miss.map((k) => `${k} is required at Start`);
    if (!(r.views || []).length) reasons.push("at least one ViewDefinition is required at Start");
    return [...reasons, ...validateViews(r.views, { atStart: true })];
  },
  validatePublish: (d) => validateViews(d.views, { atStart: false }),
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
export async function executeMvCommand(kind, mv, { designId, writeEnabled = true, reason = "" } = {}) {
  const { engine, store } = ensure();
  const doc = mvStateToDocument(mv);
  if (kind === "start" && !designId) throw new CommandError(0, "Нет designId — выберите контекст во вкладке 0");
  const state = { ...mv, __startRequest: designId ? { designId, ...doc } : null, __saveRequest: doc };
  const { next, response } = await runCommand(engine, kind, state, { writeEnabled, reason });
  // Сервер назначает устойчивые viewKey (Response DTO их не содержит): перечитываем документ,
  // чтобы форма знала ключи и не «уезжала» за tableName при следующем Save (этап 2 — GET /{id}).
  const stored = store.docs.get(response[engine.idField]);
  const storedViews = (stored?.views || []).map((v) => ({ viewKey: v.viewKey, tableName: v.tableName, type: v.type }));
  const views = (next.views || []).map((v) => {
    const key = storedViews.find((s) => s.tableName === v.tableName)?.viewKey;
    return key && !v._viewKey ? { ...v, _viewKey: key } : v;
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
