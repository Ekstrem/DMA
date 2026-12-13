/**
 * Aggregate Design Canvas (DMA, вкладка 2) — реестр, документ и команды.
 *
 * Контракт (@AR, единственный источник DTO):
 *   docs/arch/design/aggregate-design-canvas/3-command-api.md 0.1 — 5 команд:
 *     POST /api/v1/aggregate-designs                       StartAggregateDesign
 *     POST /api/v1/aggregate-designs/{id}/draft             SaveAggregateDesignDraft
 *     POST /api/v1/aggregate-designs/{id}/publish           PublishAggregateDesign
 *     POST /api/v1/aggregate-designs/{id}/revise            ReviseAggregateDesign
 *     POST /api/v1/aggregate-designs/{id}/deprecate         DeprecateAggregateDesign
 *   docs/arch/design/aggregate-design-canvas/4-query-api.md 0.1 — реестр, by-design 0..N, by-design/{key} 0/1, {id}, versions, markdown
 *   docs/arch/schemas/aggregate-design-canvas.schema.json — формы элементов
 *
 * Идентичность: designId (от BCC) + aggregateKey; aggregateDesignId — id документа ({id}).
 * Маппинг initAgg() ↔ API по §4. Не выдумываем структуру: props → sourceProps (attributes[] не заполняем, вердикт @AR e470a14a),
 * policies: text → sourceText, condition/action не заполняются (разбивку подтверждает пользователь в форме).
 * Lifecycle/concurrency — command-engine.js. Этап 1: транспорт моковый; этап 2 — Gravitee после DO-003 + SHA MRD-003.
 */

import { createCommandEngine, createMockStore, runCommand, CommandError, describeCommandError } from "./command-engine.js";
import { liveOn, liveJson as liveJsonShared } from "./live-transport";
import { attributesToText, parseAttributes } from "./value-objects.js";

export { CommandError, describeCommandError };

/* ── initAgg() → API (§4) ──────────────────────────────────────── */

const BOOL_YES = "Да";

/** Пустая строка таблицы игнорируется; служебные `_id` и селекторы с дефолтом формы (`isRoot`) не считаются. */
const isBlankRow = (row) =>
  !Object.entries(row).some(([k, v]) => !k.startsWith("_") && k !== "isRoot" && typeof v === "string" && v.trim() !== "");

/** Список VO из свободного текста формы: имена через запятую/точку с запятой/новую строку, без выдумывания. */
function splitList(text) {
  return String(text ?? "")
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Да→true, Нет→false, пусто→null (§4 onePerClient). */
function yesNoToBool(v) {
  if (v === BOOL_YES) return true;
  if (v === "Нет") return false;
  return null;
}
function boolToYesNo(b) {
  return b === true ? BOOL_YES : b === false ? "Нет" : "";
}

/**
 * Как клиент передаёт policies[].text — вердикт @AR e470a14a (ADC 3-command-api §4, a3769a3):
 * 'sourceText': text → sourceText; condition/action НЕ заполняются (клиент не выдумывает разбивку —
 * её подтверждает пользователь в форме; Publish с неразрешённой политикой → 400). Дублировать текст
 * в оба поля запрещено (ложные данные). Пустой text → строка политики не отправляется.
 */
export const POLICY_MAPPING = "sourceText";

export function aggStateToDocument(agg) {
  return {
    name: agg.name,
    createdWhen: agg.createdWhen,
    endsWhen: agg.endsWhen,
    description: agg.description,
    valueObjects: (agg.valueObjects || []).filter((v) => !isBlankRow(v)).map((v) => ({
      name: v.name,
      isRoot: v.isRoot === BOOL_YES,
      // sourceProps — ТЕКСТ (канон @AR e470a14a: attributes[] не заполняем). Если форма держит атрибуты
      // структурно (группировка + модальное окно, пожелание владельца), текст собирается из них детерминированно.
      ...(v.attributes?.length ? attributesToText(v.attributes) ? { sourceProps: attributesToText(v.attributes) } : {}
        : v.props?.trim() ? { sourceProps: v.props } : {}),
    })),
    transitions: (agg.transitions || []).filter((t) => !isBlankRow(t)).map((t) => ({ from: t.from, command: t.command, to: t.to })),
    invariants: (agg.invariants || []).filter((i) => !isBlankRow(i)).map((i) => ({ text: i.text })),
    // Поля condition/action обязаны ПРИСУТСТВОВАТЬ в DTO (PolicyDefinition, deny_unknown_fields), но остаются
    // ПУСТЫМИ: разбивку текста подтверждает человек. Сервис это допускает в Draft (пустые condition/action →
    // ошибка только на Publish: «policies: condition and action are required at Publish»), поэтому Draft/Start
    // проходят, а Publish честно блокируется до разбивки (@AR e470a14a: structure не выдумываем).
    policies: (agg.policies || []).filter((p) => !isBlankRow(p)).map((p) => ({ condition: "", action: "", sourceText: p.text })),
    commands: (agg.commands || []).filter((c) => !isBlankRow(c)).map((c) => ({ name: c.name, inputVo: splitList(c.inputVo), description: c.description })),
    events: (agg.events || []).filter((e) => !isBlankRow(e)).map((e) => ({ name: e.name, changedVo: splitList(e.changedVo), when: e.when })),
    tps: agg.tps,
    concurrency: agg.concurrency,
    onePerClient: yesNoToBool(agg.onePerClient),
    eventsPerLife: agg.eventsPerLife,
    lifetime: agg.lifetime,
    snapshots: agg.snapshots,
  };
}

/** API → initAgg(); Roundtrip без потерь: sourceProps → props, sourceText → text, массивы → текст. */
export function detailToAggState(d) {
  const uid = () => Math.random().toString(36).slice(2, 9);
  const list = (arr) => (Array.isArray(arr) ? arr.join(", ") : arr ?? "");
  return {
    _apiId: d.aggregateDesignId,
    _designId: d.designId,
    _aggregateKey: d.aggregateKey,
    _apiRevision: d.revision ?? null,
    _modelEdition: d.modelEdition ?? null,
    _apiVersion: d.version,
    _apiStatus: d.status,
    name: d.name ?? "",
    createdWhen: d.createdWhen ?? "",
    endsWhen: d.endsWhen ?? "",
    description: d.description ?? "",
    valueObjects: (d.valueObjects ?? []).map((v) => {
      // Канонические attributes[] приоритетнее текста: с миграции b852a77 (@AR, ceaba0bd) сервис несёт
      // ПОДТВЕРЖДЁННУЮ структуру [{name, type, required, cardinality}], а sourceProps может отсутствовать.
      // Раньше здесь брались только имена (a.name) и тип терялся — карточки показывали «product → —».
      const canonical = Array.isArray(v.attributes) && v.attributes.length ? v.attributes : null;
      const attributes = canonical
        ? canonical.map((a) => ({ _id: uid(), name: String(a?.name ?? ""), type: String(a?.type ?? "") }))
        : parseAttributes(v.sourceProps);
      const props = canonical ? attributesToText(attributes) : (v.sourceProps ?? attributesToText(attributes));
      return { _id: uid(), name: v.name ?? "", props, attributes, isRoot: boolToYesNo(v.isRoot) };
    }),
    transitions: (d.transitions ?? []).map((t) => ({ _id: uid(), from: t.from ?? "", command: t.command ?? "", to: t.to ?? "" })),
    invariants: (d.invariants ?? []).map((i) => ({ _id: uid(), text: i.text ?? "" })),
    policies: (d.policies ?? []).map((p) => ({ _id: uid(), text: p.sourceText ?? [p.condition, p.action].filter(Boolean).join(" → ") })),
    commands: (d.commands ?? []).map((c) => ({ _id: uid(), name: c.name ?? "", inputVo: list(c.inputVo), description: c.description ?? "" })),
    events: (d.events ?? []).map((e) => ({ _id: uid(), name: e.name ?? "", changedVo: list(e.changedVo), when: e.when ?? "" })),
    tps: d.tps ?? "",
    concurrency: d.concurrency ?? "",
    onePerClient: boolToYesNo(d.onePerClient),
    eventsPerLife: d.eventsPerLife ?? "",
    lifetime: d.lifetime ?? "",
    snapshots: d.snapshots ?? "",
  };
}

/* ── Мок-хранилище: команды + read-side ────────────────────────── */

const slug = (s) => String(s || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const ENGINE_CFG = {
  noun: "AggregateDesign",
  idField: "aggregateDesignId",
  identityLabel: "designId+aggregateKey",
  identityOf: (x) => `${x.designId}|${x.aggregateKey}`,
  idOf: (d) => d.aggregateDesignId,
  designOf: (d) => ({ designId: d.designId, aggregateKey: d.aggregateKey }),
  stateKeyOf: { aggregateKey: "_aggregateKey" },
  newId: () => crypto.randomUUID(),
  docOf: (x) => {
    const { designId, aggregateKey, aggregateDesignId, expectedVersion, expectedRevision, expectedSourceFieldsHash, version, status, reason, ...rest } = x;
    return rest;
  },
  fingerprintIgnore: [],
  validateStart: (r) => {
    const miss = ["designId", "aggregateKey", "name", "createdWhen"].filter((k) => !r[k] || !String(r[k]).trim());
    return miss.map((k) => `${k} is required at Start`);
  },
  validatePublish: (d) => {
    const miss = ["description"].filter((k) => !d[k] || !String(d[k]).trim());
    return miss.map((k) => `${k} is required at Publish`);
  },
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

export function resetMockAgg(seed = []) {
  store = createMockStore();
  engine = createCommandEngine(ENGINE_CFG, store);
  for (const d of seed) store.docs.set(d.aggregateDesignId, JSON.parse(JSON.stringify(d)));
}

/* ── Read-side (4-query-api) ───────────────────────────────────── */

function card(d) {
  return {
    aggregateDesignId: d.aggregateDesignId,
    designId: d.designId,
    aggregateKey: d.aggregateKey,
    name: d.name,
    status: d.status,
    version: d.version,
    updatedAt: d.updatedAt ?? "2026-12-09T00:00:00Z",
  };
}

/** Реестр: фильтры designId/aggregateKey/status/q; total — полный после фильтров (§3). */
export function listAggregateDesigns(params = {}) {
  const { store } = ensure();
  const q = (params.q || "").toLowerCase();
  const all = [...store.docs.values()].filter(
    (d) =>
      (!params.designId || d.designId === params.designId) &&
      (!params.aggregateKey || d.aggregateKey === params.aggregateKey) &&
      (!params.status || d.status === params.status) &&
      (!q || d.name.toLowerCase().includes(q) || (d.description || "").toLowerCase().includes(q))
  );
  all.sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")) || a.aggregateDesignId.localeCompare(b.aggregateDesignId));
  const page = Number(params.page) || 1;
  const pageSize = Number(params.pageSize) || 20;
  return Promise.resolve({ items: all.slice((page - 1) * pageSize, page * pageSize).map(card), total: all.length, page, pageSize });
}

/** by-design: 0..N документов дизайна. */
export function listByDesign(designId) {
  const { store } = ensure();
  return Promise.resolve([...store.docs.values()].filter((d) => d.designId === designId).map((d) => ({ ...d })));
}

/** by-design/{aggregateKey}: 0 или 1. */
export function getByDesignKey(designId, aggregateKey) {
  const { store } = ensure();
  return Promise.resolve([...store.docs.values()].filter((d) => d.designId === designId && d.aggregateKey === aggregateKey).map((d) => ({ ...d })));
}

/** Полный документ по {id}; 404 если нет. */
export function getAggregateDesign(id) {
  const { store } = ensure();
  const d = store.docs.get(id);
  return d ? Promise.resolve({ ...d }) : Promise.reject(new CommandError(404, "AggregateDesign not found"));
}

/** Канонический Markdown: детерминирован — одинаковый документ → одинаковые bytes (§4). */
export function aggregateDesignMarkdown(d) {
  const esc = (s) => String(s ?? "").replace(/\n/g, " ");
  const lines = [`# Aggregate Design: ${d.name}`, "", `- designId: ${d.designId}`, `- aggregateKey: ${d.aggregateKey}`, `- status: ${d.status}`, `- version: ${d.version}`, "", "## Lifecycle", `- Created when: ${esc(d.createdWhen)}`, `- Ends when: ${esc(d.endsWhen)}`, "", "## Description", esc(d.description), "", "## Value Objects"];
  for (const v of d.valueObjects || []) lines.push(`- ${v.name}${v.isRoot ? " (root)" : ""}${v.sourceProps ? ` — ${esc(v.sourceProps)}` : ""}`);
  lines.push("", "## Transitions");
  for (const t of d.transitions || []) lines.push(`- ${esc(t.from)} → ${esc(t.to)} via ${esc(t.command)}`);
  lines.push("", "## Invariants");
  for (const i of d.invariants || []) lines.push(`- ${esc(i.text)}`);
  lines.push("", "## Commands");
  for (const c of d.commands || []) lines.push(`- ${c.name}(${(c.inputVo || []).join(", ")}) — ${esc(c.description)}`);
  lines.push("", "## Events");
  for (const e of d.events || []) lines.push(`- ${e.name} changes ${(e.changedVo || []).join(", ")} when ${esc(e.when)}`);
  return lines.join("\n") + "\n";
}

/* ── Команды (3-command-api) ───────────────────────────────────── */

/**
 * Команда над состоянием формы. `aggregateKey` обязателен для Start; для существующего берётся из `_aggregateKey`.
 * Повторный Save → /draft того же aggregateDesignId; Start только для нового документа.
 */

/* ── Живой транспорт (FE-002 этап 2) ───────────────────────────────
 * Base URL берётся из настроек: host из bcApi.baseUrl + канонический путь артефакта
 * (`/api/v1/aggregate-designs`). Ключ Gravitee один на все пять API (проверено на стенде).
 * Мок-движок остаётся для демо/снимок-режима — живой путь включается только при заданных
 * Base URL и ключе.
 */

const ARTIFACT = "aggregate-designs";
const liveJson = (method, path, body) => liveJsonShared(ARTIFACT, method, path, body, CommandError);

/** Ответ CommandResponse → форма движка (version/status/result/reasons) + состояние формы. */
function fromLiveResponse(r, agg, { designId, key }) {
  const response = { version: r?.version, status: r?.status, result: r?.result ?? "Success", reasons: r?.reasons ?? [] };
  const next = {
    ...agg,
    _apiId: r?.aggregateDesignId ?? agg._apiId,
    _designId: r?.designId ?? designId ?? agg._designId,
    _aggregateKey: r?.aggregateKey ?? key ?? agg._aggregateKey,
    _apiRevision: r?.revision ?? agg._apiRevision ?? null,
    _modelEdition: r?.modelEdition ?? agg._modelEdition ?? null,
    _apiVersion: r?.version ?? agg._apiVersion,
    _apiStatus: r?.status ?? agg._apiStatus,
    _apiResult: response.result,
    _apiReasons: response.reasons,
  };
  return { response, next };
}

/** Живой путь: те же пять команд, но POST через Gravitee. */
async function liveAggCommand(kind, agg, { designId, aggregateKey, reason }) {
  const doc = aggStateToDocument(agg);
  const id = agg._apiId;
  // ADR-005: на записи — только expectedRevision
  const concurrent = { expectedRevision: agg._apiRevision ?? agg._apiVersion }; // легаси-чтение: старые загруженные состояния без revision
  const key = agg._aggregateKey ?? aggregateKey ?? slug(agg.name);

  if (kind === "start") {
    if (!designId) throw new CommandError(0, "Нет designId — выберите контекст во вкладке 0");
    if (!key) throw new CommandError(0, "Нет aggregateKey — задайте имя агрегата");
    const r = await liveJson("POST", "", { designId, aggregateKey: key, ...doc });
    return fromLiveResponse(r, agg, { designId, key });
  }
  if (!id) throw new CommandError(0, "Документ ещё не создан: сначала Start");
  if (kind === "save") {
    const r = await liveJson("POST", `/${encodeURIComponent(id)}/draft`, { ...concurrent, ...doc });
    return fromLiveResponse(r, agg, { designId, key });
  }
  const body = kind === "deprecate" ? { ...concurrent, reason } : { ...concurrent };
  const r = await liveJson("POST", `/${encodeURIComponent(id)}/${kind}`, body);
  return fromLiveResponse(r, agg, { designId, key });
}

/** Живое чтение: документы дизайна (0..N) — для загрузки ADC выбранного контекста. */
export async function loadAggregateByDesignLive(designId) {
  if (!liveOn()) return null;
  const arr = await liveJson("GET", `/by-design/${encodeURIComponent(designId)}`);
  // Контракт 4-query-api: by-design возвращает МАССИВ (0..N). Не-массив — аномалия, не подставляем чужой документ.
  return Array.isArray(arr) ? arr : [];
}

export async function executeAggCommand(kind, agg, { designId, aggregateKey = null, writeEnabled = true, reason = "" } = {}) {
  if (liveOn()) return liveAggCommand(kind, agg, { designId, aggregateKey, reason });
  const { engine } = ensure();
  const doc = aggStateToDocument(agg);
  const key = agg._aggregateKey ?? aggregateKey ?? slug(agg.name);
  if (kind === "start") {
    if (!designId) throw new CommandError(0, "Нет designId — выберите контекст во вкладке 0");
    if (!key) throw new CommandError(0, "Нет aggregateKey — задайте имя агрегата");
  }
  const state = {
    ...agg,
    __startRequest: designId ? { designId, aggregateKey: key, ...doc } : null,
    __saveRequest: doc,
  };
  return runCommand(engine, kind, state, { writeEnabled, reason });
}

export async function saveAggregateDesign(agg, opts) {
  return executeAggCommand(agg._apiId ? "save" : "start", agg, opts);
}

export function isWriteEnabled(settings) {
  const s = typeof settings === "object" ? settings : { writeEnabled: true };
  return Boolean(s.writeEnabled);
}
