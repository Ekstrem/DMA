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

/** Пустая форма ADC с createdWhen (обязателен в DTO): значение задаётся при создании формы, не при отправке. */
const emptyAgg = () => ({ ...initAgg(), createdWhen: new Date().toISOString() });

export const INITIAL_TAB = "ctx";

/** Канонический порядок вкладок: 0 Контекст, 1 BCC, 2 ADC, 3 Command, 4 Query, 5 MV. */
export const TAB_ORDER = ["ctx", "bc", "agg", "cmd", "query", "mv"];

const EXPORT_KEYS = ["bc", "agg", "cmd", "query", "mv"];

/** Ключ экспорта для вкладки; null — экспорт отсутствует (вкладка 0). */
export function EXPORT_TARGET(tab) {
  return EXPORT_KEYS.includes(tab) ? tab : null;
}

/**
 * Метка режима реестра на вкладке 0: live — «preview · live · read-only», иначе — снимок «snapshot · <дата> · N»
 * (FE-011). Компонент и тест используют одну функцию.
 */
export function registryModeLabel(live, snapshotMeta = null) {
  if (live) return "preview · live · read-only";
  const day = String(snapshotMeta?.fetchedAt || "").slice(0, 10);
  return `snapshot · ${day} · ${snapshotMeta?.count ?? 0}`;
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
        app.setTab("bc");
        app.showToast(`Выбран демо-набор: ${item.name} (${item.status})`);
        return true;
      }
      // Live (стенд) и snapshot (FE-011) — один путь: полный документ → detailToBcState (тот же маппинг)
      try {
        const detail = await getCanvas(item.id);
        app.setBc(detailToBcState(detail)); // version/status — из detail, как есть
        // FE-002 этап 2: подтянуть ADC-документ выбранного дизайна (если есть); ошибка ADC не блокирует BCC
        if (isLiveMode()) {
          try {
            const list = await loadAggregateByDesignLive(item.designId);
            app.setAgg(list && list.length ? detailToAggState(list[0]) : emptyAgg());
          } catch {
            app.setAgg(emptyAgg());
          }
          // FE-005 etap 2: MV-documents of the design (0..N) -> tab 5 opens the first projection
          try {
            const mvs = await loadMvByDesignLive(item.designId);
            app.setMv(mvs && mvs.length ? detailToMvState(mvs[0]) : initMV());
          } catch {
            app.setMv(initMV());
          }
          // FE-003/004: Command API and Query API documents of the design (live transport written against DTO)
          try {
            const cmds = await loadCmdByDesignLive(item.designId);
            app.setCmd(cmds && cmds.length ? detailToCmdState(cmds[0]) : initCmd());
          } catch {
            app.setCmd(initCmd());
          }
          try {
            const queries = await loadQueryByDesignLive(item.designId);
            app.setQuery(queries && queries.length ? detailToQueryState(queries[0]) : initQuery());
          } catch {
            app.setQuery(initQuery());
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
      app.setDesignId(id);
      app.setBc(initBC());
      app.setAgg(emptyAgg());
      app.setCmd(initCmd());
      app.setMv(initMV());
      app.setQuery(initQuery());
      app.setTab("bc");
      app.showToast(`Новый дизайн: ${id.slice(0, 8)}…`);
    },
  };
}

/* ── Группировка вкладки 0 по субдоменам (пожелание владельца 2026-12-10) ────────────────
 * Субдомен = стратегическая классификация контекста (PDR: Core / Supporting / Generic) —
 * поле `classification` документа BCC. Порядок групп: Core → Supporting → Generic →
 * «не указан» → демо-набор. Поиск/фильтр не ломает группировку: пустые группы не рисуются.
 */

export const SUBDOMAIN_ORDER = ["core", "supporting", "generic", ""];

export const SUBDOMAIN_LABEL = {
  core: "Core Domain — ядро",
  supporting: "Supporting Subdomain — поддержка",
  generic: "Generic Subdomain — общее",
  "": "Субдомен не указан",
  demo: "Демо-набор (5 вкладок)",
};

/** Ключ субдомена карточки: demo → "demo", иначе classification в нижнем регистре, неизвестное → "". */
export function subdomainKeyOf(item) {
  if (item?.demo) return "demo";
  const k = String(item?.classification ?? "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(SUBDOMAIN_LABEL, k) && k !== "demo" ? k : "";
}

/** items → [{ key, title, items }] в каноническом порядке; пустые группы отсутствуют. */
export function groupBySubdomain(items = []) {
  const buckets = new Map();
  for (const it of items) {
    const k = subdomainKeyOf(it);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k).push(it);
  }
  return [...SUBDOMAIN_ORDER, "demo"]
    .filter((k) => buckets.has(k))
    .map((k) => ({ key: k, title: SUBDOMAIN_LABEL[k], items: buckets.get(k) }));
}
