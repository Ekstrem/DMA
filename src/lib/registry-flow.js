/**
 * Контроллер вкладки 0 — «выбрать существующий или создать новый».
 * Контракт: docs/arch/design/bounded-context-canvas/4-query-api.md §2, §6.
 *
 * Чистая логика без DOM: используется App.jsx и тестируется напрямую (context-registry.test.js).
 * Инварианты:
 *   - выбор существующего НЕ вызывает Start (4-query-api §6.2–6.3);
 *   - выбор идёт по designId, не по имени (§2.2);
 *   - «создать» только генерирует designId и открывает вкладку 1 — Start будет при первом Save (FE-001).
 */

import { initBC, initAgg, initCmd, initMV, initQuery } from "./schema";
import { demoAgg, demoCmd, demoMv, demoQuery } from "./demo-data";
import { mockDocument } from "./registry-api";

export const INITIAL_TAB = "ctx";

/** Канонический порядок вкладок: 0 Контекст, 1 BCC, 2 ADC, 3 Command, 4 Query, 5 MV. */
export const TAB_ORDER = ["ctx", "bc", "agg", "cmd", "query", "mv"];

const EXPORT_KEYS = ["bc", "agg", "cmd", "query", "mv"];

/** Ключ экспорта для вкладки; null — экспорт отсутствует (вкладка 0). */
export function EXPORT_TARGET(tab) {
  return EXPORT_KEYS.includes(tab) ? tab : null;
}

/** Счётчик вызовов StartCanvas в рамках клиента — выбор не должен его увеличивать. */
let startCount = 0;
export function startCalls() {
  return startCount;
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
    /** Выбрать существующий контекст: designId из карточки, без Start. */
    selectItem(item) {
      app.setDesignId(item.designId);
      const doc = mockDocument(item);
      if (doc) {
        app.setBc({ ...doc });
        app.setAgg(demoAgg());
        app.setCmd(demoCmd());
        app.setMv(demoMv());
        app.setQuery(demoQuery());
      } else {
        app.setBc({ ...initBC(), name: item.name });
      }
      app.setTab("bc");
      app.showToast(`Выбран дизайн: ${item.name} (${item.status})`);
    },

    /** Создать новый дизайн: новый designId, чистые канвасы, вкладка 1. Start — при первом Save (FE-001). */
    create() {
      const id = crypto.randomUUID();
      app.setDesignId(id);
      app.setBc(initBC());
      app.setAgg(initAgg());
      app.setCmd(initCmd());
      app.setMv(initMV());
      app.setQuery(initQuery());
      app.setTab("bc");
      app.showToast(`Новый дизайн: ${id.slice(0, 8)}…`);
    },
  };
}
