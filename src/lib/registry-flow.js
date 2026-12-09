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

export const INITIAL_TAB = "ctx";

/** Канонический порядок вкладок: 0 Контекст, 1 BCC, 2 ADC, 3 Command, 4 Query, 5 MV. */
export const TAB_ORDER = ["ctx", "bc", "agg", "cmd", "query", "mv"];

const EXPORT_KEYS = ["bc", "agg", "cmd", "query", "mv"];

/** Ключ экспорта для вкладки; null — экспорт отсутствует (вкладка 0). */
export function EXPORT_TARGET(tab) {
  return EXPORT_KEYS.includes(tab) ? tab : null;
}

/**
 * Метка режима реестра на вкладке 0 (FE-007): live — «preview · live · read-only», мок — «демо-данные».
 * Компонент и тест используют одну функцию.
 */
export function registryModeLabel(live) {
  return live ? "preview · live · read-only" : "демо-данные";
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
      if (isLiveMode()) {
        try {
          const detail = await getCanvas(item.id);
          app.setBc(detailToBcState(detail)); // version/status — из detail, как есть
        } catch (e) {
          app.showToast(`Не загружен «${item.name}»: ${e.status ? `HTTP ${e.status}` : ""} ${e.message}`.trim());
          return false;
        }
      } else {
        const doc = mockDocument(item);
        if (doc) {
          app.setBc({ ...doc, _apiId: item.id, _designId: item.designId, _apiStatus: item.status, _apiVersion: item.version });
          app.setAgg(demoAgg());
          app.setCmd(demoCmd());
          app.setMv(demoMv());
          app.setQuery(demoQuery());
        } else {
          app.setBc({ ...initBC(), name: item.name, _apiId: item.id, _designId: item.designId, _apiStatus: item.status, _apiVersion: item.version });
        }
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
      app.setAgg(initAgg());
      app.setCmd(initCmd());
      app.setMv(initMV());
      app.setQuery(initQuery());
      app.setTab("bc");
      app.showToast(`Новый дизайн: ${id.slice(0, 8)}…`);
    },
  };
}
