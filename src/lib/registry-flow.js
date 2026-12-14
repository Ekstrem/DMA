/**
 * Контроллер вкладки 0 — «выбрать существующий или создать новый» + загрузка документа.
 * Контракт: docs/arch/design/bounded-context-canvas/4-query-api.md §2, §6; preview-slice-bcc.md §2 (@FE).
 *
 * Чистая логика без DOM: используется App.jsx и тестируется напрямую (context-registry.test.js).
 * Инварианты:
 *   - выбор существующего НЕ вызывает Start (4-query-api §6.2–6.3); выбор идёт по designId (§2.2);
 *   - live-режим: документ загружается GET /{id} и маппится CanvasDetailResponse → initBC по 3-command-api §4;
 *     мок-документ для реальных записей не подставляется (FE-007);
 *   - перед изменением version берётся из detail, не из списка (§2.4);
 *   - «создать» только генерирует designId и открывает вкладку 1 — Start при первом Save (FE-001).
 */

import { initBC, initAgg, initCmd, initMV, initQuery } from "./schema";
import { demoAgg, demoCmd, demoMv, demoQuery } from "./demo-data";
import { isLiveMode, getCanvas, detailToBcState, mockDocument } from "./registry-api";
import { loadAggregateByDesignLive, detailToAggState } from "./agg-api";
import { loadMvByDesignLive, detailToMvState } from "./mv-api";
import { loadCmdByDesignLive, detailToCmdState } from "./cmd-api";
import { loadQueryByDesignLive, detailToQueryState } from "./query-api";
import { firstSnapshotAggState, snapshotAggregatesOf } from "./agg-from-snapshot";

/** Пустая форма ADC с createdWhen (обязателен в DTO): значение задаётся при создании формы, не при отправке. */
const emptyAgg = () => ({ ...initAgg(), createdWhen: new Date().toISOString() });

/**
 * Пустые канвасы остальных четырёх вкладок для выбранного контекста (каркас DMA: формы редактируются).
 * contextName — из документа BCC, чтобы Save был возможен без повторного ввода имени контекста;
 * если в сервисе документов нет, вкладки показывают пустую форму ЭТОГО контекста, а не данные прошлого выбора.
 */
export function emptyCanvasStates(contextName = "") {
  const ctx = String(contextName ?? "");
  return {
    agg: emptyAgg(),
    cmd: { ...initCmd(), contextName: ctx },
    mv: { ...initMV(), contextName: ctx },
    query: { ...initQuery(), contextName: ctx },
  };
}

export const INITIAL_TAB = "ctx";

/** Канонический порядок вкладок: 0 Контекст, 1 BCC, 2 ADC, 3 Command, 4 Query, 5 MV. */
export const TAB_ORDER = ["ctx", "bc", "agg", "cmd", "query", "mv", "prof"];

const EXPORT_KEYS = ["bc", "agg", "cmd", "query", "mv"];

/** Ключ экспорта для вкладки; null — экспорт отсутствует (вкладка 0). */
export function EXPORT_TARGET(tab) {
  return EXPORT_KEYS.includes(tab) ? tab : null;
}

/**
 * Метка режима реестра на вкладке 0: live — «preview · live» (доступность ЗАПИСИ определяет шлюз:
 * плашка read-only/probe живёт в панели канваса, а не здесь — после DO-002 запись открыта, метка «read-only» лгала);
 * иначе — снимок «snapshot · <дата> · N» (FE-011). Компонент и тест используют одну функцию.
 */
export function registryModeLabel(live, snapshotMeta = null) {
  if (live) return "preview · live";
  // ВРЕМЯ СНИМКА В МЕТКЕ (@LM af797f8e, @TE d88b5243): без него «snapshot · дата · N» не говорит, насколько
  // снимок стар, и это уже дважды рождало ложный вывод «старый бандл / пропавший контекст». Формат:
  // «snapshot · 2026-12-13 16:15Z · 104»; если времени нет — прежний вид с одной датой.
  const raw = String(snapshotMeta?.fetchedAt || "");
  const day = raw.slice(0, 10);
  const time = raw.length >= 16 ? `${raw.slice(0, 16).replace("T", " ")}Z` : "";
  return `snapshot · ${time || day} · ${snapshotMeta?.count ?? 0}`;
}

/** Счётчик вызовов StartCanvas: выбор не должен его увеличивать. Подключается в FE-001 (Start). */
let startCount = 0;
export function startCalls() {
  return startCount;
}
export function registerStart() {
  startCount += 1;
}

/**
 * @param {{
 *   designId: string|null,
 *   setDesignId: Function, setTab: Function, setBc: Function,
 *   setAgg: Function, setCmd: Function, setMv: Function, setQuery: Function,
 *   showToast: Function
 * }} app — состояние/сеттеры App
 */
export function createRegistryController(app) {
  return {
    /**
     * Выбрать существующий контекст. Возвращает Promise: в live-режиме ждёт GET /{id}.
     * Ошибка загрузки документа не меняет вкладку — пользователь видит причину и остаётся в реестре.
     */
    async selectItem(item) {
      app.setDesignId(item.designId);
      // Демо Chat — единственный контекст с набором 5 вкладок (demo-data); в live не приходит с стенда
      const demo = mockDocument(item);
      if (demo && !isLiveMode()) {
        app.setBc({ ...demo, _apiId: item.id, _designId: item.designId, _apiStatus: item.status, _apiVersion: item.version });
        app.setAgg(demoAgg());
        app.setCmd(demoCmd());
        app.setMv(demoMv());
        app.setQuery(demoQuery());
        app.setAggOptions?.([]);
        app.setTab("bc");
        app.showToast(`Выбран демо-набор: ${item.name} (${item.status})`);
        return true;
      }
      // Live (стенд) и snapshot (FE-011) — один путь: полный документ → detailToBcState (тот же маппинг)
      try {
        const detail = await getCanvas(item.id);
        const bcState = detailToBcState(detail); // version/status — из detail, как есть
        app.setBc(bcState);
        const ctxName = bcState.name || item.name || "";
        // Каркас DMA: все пять вкладок относятся к ВЫБРАННОМУ контексту. Сначала — чистое состояние
        // этого контекста (никаких документов прошлого выбора), затем live-документы, если они есть.
        const fresh = emptyCanvasStates(ctxName);
        app.setAgg(fresh.agg);
        app.setCmd(fresh.cmd);
        app.setMv(fresh.mv);
        app.setQuery(fresh.query);
        /* Агрегаты контекста из материализованного представления 03-ddd (снимок): вкладка 2 показывает
           РЕДАКТИРУЕМУЮ форму с данными агрегата, а не пустую форму и не текст документа.
           Если сервис отдал документ ADC (live) — он приоритетнее снимка (ниже перезапишет). */
        const snapAggs = snapshotAggregatesOf(ctxName);
        app.setAggOptions?.(snapAggs.map((a) => ({ key: a.aggregateName, origin: a.contextDir, aggregate: a })));
        // createdWhen обязателен в DTO (3-command-api §4): форма из снимка наследует его от пустой формы
        if (snapAggs.length) app.setAgg({ ...firstSnapshotAggState(ctxName), createdWhen: fresh.agg.createdWhen });
        // FE-002/003/004/005 этап 2: документы выбранного дизайна (если есть); ошибка одной вкладки не блокирует другие
        if (isLiveMode()) {
          try {
            const list = await loadAggregateByDesignLive(item.designId);
            if (list && list.length) app.setAgg(detailToAggState(list[0]));
          } catch {
            /* остаётся форма из снимка */
          }
          try {
            const mvs = await loadMvByDesignLive(item.designId);
            if (mvs && mvs.length) app.setMv(detailToMvState(mvs[0]));
          } catch {
            /* остаётся пустая форма контекста */
          }
          try {
            const cmds = await loadCmdByDesignLive(item.designId);
            if (cmds && cmds.length) app.setCmd(detailToCmdState(cmds[0]));
          } catch {
            /* остаётся пустая форма контекста */
          }
          try {
            const queries = await loadQueryByDesignLive(item.designId);
            if (queries && queries.length) app.setQuery(detailToQueryState(queries[0]));
          } catch {
            /* остаётся пустая форма контекста */
          }
        }
      } catch (e) {
        app.showToast(`Не загружен «${item.name}»: ${e.status ? `HTTP ${e.status}` : ""} ${e.message}`.trim());
        return false;
      }
      app.setTab("bc");
      app.showToast(`Выбран дизайн: ${item.name} (${item.status})`);
      return true;
    },

    /** Создать новый дизайн: новый designId, чистые канвасы, вкладка 1. Start — при первом Save (FE-001). */
    create() {
      const id = crypto.randomUUID();
      const fresh = emptyCanvasStates("");
      app.setDesignId(id);
      app.setBc(initBC());
      app.setAgg(fresh.agg);
      app.setCmd(fresh.cmd);
      app.setMv(fresh.mv);
      app.setQuery(fresh.query);
      app.setAggOptions?.([]);
      app.setTab("bc");
      app.showToast(`Новый дизайн: ${id.slice(0, 8)}…`);
    },
  };
}

/* ── Группировка вкладки 0: ПРОЕКТ → СУБДОМЕН (FE-013, исправление FE-012) ───────────
 * Владелец 2026-12-10 14:40: «Я просил группировку по субдоменам, а не стратегической роли…
 * На первом шаге разрешаю классифицировать по проектам». FE-012 группировала по classification
 * (Core/Supporting/Generic) — это стратегическая РОЛЬ контекста, не субдомен; теперь только метка.
 * Канон @AR 3da21864: project (XDiary/Chat/null) и subdomain (string|null, ≤120) приходят в документе BCC;
 * субдомен заполняет владелец модели, из classification НЕ вычисляется.
 *
 * Структура: группа 1-го уровня — проект (алфавитный порядок, счётчик), внутри — подгруппы по субдомену,
 * если он заполнен хотя бы у одного контекста проекта (null → «Субдомен не указан», не теряется);
 * если ни у одного не заполнен — подгрупп не рисуем. Демо-набор — последней группой.
 */

export const NO_SUBDOMAIN_LABEL = "Субдомен не указан";
export const NO_PROJECT_LABEL = "Проект не указан";
export const DEMO_GROUP_LABEL = "Демо-набор (5 вкладок)";

/** Ключ группы 1-го уровня: demo → "demo"; иначе project (как есть) или «не указан». */
export function projectKeyOf(item) {
  if (item?.demo) return "demo";
  const p = String(item?.project ?? "").trim();
  return p || "";
}

/** Ключ подгруппы: субдомен дословно (trim), иначе null → «не указан». */
export function subdomainKeyOf(item) {
  const sd = String(item?.subdomain ?? "").trim();
  return sd || null;
}

/** items → [{ key, title, count, items, subgroups: [{ key, title, items }] | null }] */
export function groupByProject(items = []) {
  const projects = new Map();
  for (const it of items) {
    const pk = projectKeyOf(it);
    if (!projects.has(pk)) projects.set(pk, []);
    projects.get(pk).push(it);
  }
  // демо — всегда последним; проекты — алфавитно, «не указан» — перед демо
  const keys = [...projects.keys()].sort((a, b) => {
    if (a === "demo") return 1;
    if (b === "demo") return -1;
    if (a === "") return 1;
    if (b === "") return -1;
    return a.localeCompare(b, "ru");
  });
  return keys.map((pk) => {
    const list = projects.get(pk);
    const isDemo = pk === "demo";
    const title = isDemo ? DEMO_GROUP_LABEL : (pk || NO_PROJECT_LABEL);
    // подгруппы по субдомену — только если заполнен хотя бы у одного; для демо не рисуем
    const anySubdomain = !isDemo && list.some((it) => subdomainKeyOf(it) !== null);
    let subgroups = null;
    if (anySubdomain) {
      const sd = new Map();
      for (const it of list) {
        const k = subdomainKeyOf(it);
        const kk = k ?? "";
        if (!sd.has(kk)) sd.set(kk, []);
        sd.get(kk).push(it);
      }
      const sdKeys = [...sd.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, "ru")));
      subgroups = sdKeys.map((k) => {
        const subItems = sd.get(k);
        return { key: k || null, title: k || NO_SUBDOMAIN_LABEL, items: subItems, count: subItems.length, active: activeCountOf(subItems), fixtures: fixtureCountOf(subItems) };
      });
    }
    // СЧЁТЧИКИ ГРУППЫ (2026-12-13, @LM 4d7483ec): «Chat 21» при 5 реальных активных контекстах читается как
    // 21 контекст — это класс «total ≠ контексты» на витрине. Показываем и всего, и активных (не Deprecated):
    // каждый revise/deprecate/прогон прибора создаёт версию, поэтому total растёт, а активных не прибавляется.
    // Отдельно считаем объявленные reuse-фикстуры приборов (@AR ced25c7d) — иначе «active» путает продукты и фикстуры.
    return { key: pk, title, count: list.length, active: activeCountOf(list), fixtures: fixtureCountOf(list), items: list, subgroups };
  });
}

/** Активные (не Deprecated) в списке — второй счётчик для подписи группы. */
function activeCountOf(list) {
  return (list ?? []).filter((it) => String(it?.status ?? "") !== "Deprecated").length;
}

/**
 * Объявленные reuse-фикстуры приборов (FE-025): активный документ с меткой sourceFields["probe.reuse"]=true.
 * Это НЕ мусор и НЕ продукт — отдельная категория, поэтому в подписи она показывается отдельно
 * (@AR c7108692 / @LM ced25c7d: «одно слово active без разложения порождает противоречие через день»).
 */
function fixtureCountOf(list) {
  return (list ?? []).filter(
    (it) => String(it?.status ?? "") !== "Deprecated" && it?._sourceFields?.["probe.reuse"] === true,
  ).length;
}

/**
 * Подпись счётчика для витрины (@AR 61c465d3 + ced25c7d): «N (активных M)», для ПОЛНОСТЬЮ активной
 * группы — просто «N»; если среди активных есть объявленные фикстуры — «N (активных M, из них фикстур K)».
 * Все числа считаются из ОДНОГО списка — двумя запросами они бы снова разошлись.
 */
export function formatGroupCount(count, active, fixtures = 0) {
  const total = Number(count ?? 0);
  const act = Number(active ?? total);
  const fix = Number(fixtures ?? 0);
  if (act >= total && fix === 0) return `${total}`;
  // ФИНАЛЬНЫЙ ФОРМАТ (@DO 2c47ab08): «активных 6: продуктов 5 + фикстур 1» — оба слагаемых явные,
  // поэтому «33» (история) и «6» (живое) не спорят. Порядок «продуктов N + фикстур K» выбран без
  // склонений: «1 фикстура / 2 фикстуры / 5 фикстур» — источник ошибок в подписи.
  if (fix > 0) return `${total} (активных ${act}: ${plural(act - fix, "продукт", "продукта", "продуктов")} + ${plural(fix, "фикстура", "фикстуры", "фикстур")})`;
  return `${total} (активных ${act})`;
}

/**
 * Русское склонение числительных (@LM f915f351: формат утверждён дословно — «5 продуктов + 1 фикстура»).
 * Правило: 1/21/31 → one; 2–4/22–24 → few; 11–14 всегда many.
 */
function plural(n, one, few, many) {
  const abs = Math.abs(Number(n) || 0);
  const d10 = abs % 10;
  const d100 = abs % 100;
  if (d10 === 1 && d100 !== 11) return `${abs} ${one}`;
  if (d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14)) return `${abs} ${few}`;
  return `${abs} ${many}`;
}

/* ── Совместимость: старые имена FE-012 (classification) — только для метки на карточке ── */

/** Метка на карточке: classification как есть (Core/Supporting/Generic), пусто → null. Не группа. */
export function classificationLabelOf(item) {
  const c = String(item?.classification ?? "").trim();
  return c || null;
}

/** Короткая метка устаревшего снимка для плашки: «снимок устарел · до миграции»; null, если снимок актуален. Полную причину даёт staleReason. */
export function staleLabel(stale) {
  if (!stale || typeof stale !== "object") return null;
  return "снимок устарел · статусы не актуальны";
}

/** Подсказка к метке — фиксированный текст (@AR b92686c2): без служебной причины (прогоны/SHA/инструменты — не на Pages). */
export function staleHint(stale) {
  if (!stale || typeof stale !== "object") return "";
  const since = String(stale.since ?? "").trim();
  return `Снимок снят до последней миграции — статусы на этой странице НЕ актуальны; актуальные — в живом реестре.${since ? ` (пометка с ${since})` : ""}`;
}
