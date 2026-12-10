import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import CanvasActions from "../components/CanvasActions.jsx";
import { initQuery } from "../lib/schema.js";
import { queryDraftBlockers, queryPublishBlockers } from "../lib/query-api.js";

/**
 * FE-015 (RENDER + предупреждение ДО отправки): панель команд показывает число причин, блокирующих
 * Save и Publish, и объясняет их в title.
 *
 * ФАКТ по сервису (живой зонд 2026-12-10, три варианта тела): Draft с ПУСТОЙ структурой сервис
 * принимает (Start 200), Publish — нет (400). Start 400 даёт только НЕВАЛИДНАЯ структура
 * (например, эндпоинт ссылается на необъявленный Response DTO). Поэтому гейт Save стоит на
 * невалидной структуре, а не на пустой: пустоту ловит гейт Publish.
 *
 * Что тест НЕ проверяет: сам клик (e2e @TE) и живую отправку (прогон §8 после 5-го SHA).
 */
const base = () => {
  const q = initQuery();
  q.contextName = "Probe";
  q.endpoints = [{ _id: "e", method: "GET", uri: "/api/v1/probe", description: "d", responseDto: "ProbeItem", mvSource: "probe_view" }];
  q.responseDtos = [{ _id: "d", name: "ProbeItem", fields: "", _fields: [], _isList: false }];
  q.consumers = [{ _id: "c", consumer: "UI", endpoints: "", _endpoints: [], purpose: "" }];
  return q;
};

/** Невалидная на уровне Draft структура: потребитель ссылается на необъявленный endpoint. */
const invalidDraft = () => {
  const q = base();
  q.consumers = [{ _id: "c", consumer: "UI", endpoints: "", _endpoints: [{ _id: "u", uri: "/api/v1/ghost" }], purpose: "Список" }];
  return q;
};

/** Полностью подтверждённая структура. */
const confirmed = () => {
  const q = base();
  q.responseDtos = [{ _id: "d", name: "ProbeItem", fields: "", _fields: [{ _id: "f", name: "id", type: "Uuid", sourceColumn: "probe_view.id", computedExpression: "" }], _isList: false }];
  q.consumers = [{ _id: "c", consumer: "UI", endpoints: "", _endpoints: [{ _id: "u", uri: "/api/v1/probe" }], purpose: "Список" }];
  return q;
};

const render = (doc) =>
  renderToStaticMarkup(
    <CanvasActions
      bc={doc}
      docLabel="Query API"
      onSave={() => {}}
      onPublish={() => {}}
      onRevise={() => {}}
      onDeprecate={() => {}}
      showToast={() => {}}
      publishBlockers={queryPublishBlockers}
      saveBlockers={queryDraftBlockers}
    />
  );

describe("FE-015: панель команд предупреждает до отправки", () => {
  it("пустая структура: Save не блокируется (сервис Draft принимает), Publish — блокируется", () => {
    const doc = base();
    expect(queryDraftBlockers(doc)).toEqual([]); // факт: Start 200 на пустой структуре
    expect(queryPublishBlockers(doc).length).toBeGreaterThan(0);
    const markup = render(doc);
    expect(markup).toContain('data-blockers="0"'); // индикатор Save
    expect(markup).toContain("⚠"); // индикатор Publish
  });

  it("невалидная структура (потребитель ссылается на необъявленный endpoint): Save тоже помечен", () => {
    const doc = invalidDraft();
    const saveBlockers = queryDraftBlockers(doc);
    expect(saveBlockers.length).toBeGreaterThan(0);
    expect(saveBlockers.join(" | ")).toMatch(/references unknown GET endpoint/);
    const markup = render(doc);
    expect(markup).toContain(`data-blockers="${saveBlockers.length}"`);
  });

  it("подтверждённая структура: ни Save, ни Publish не блокируются", () => {
    const doc = confirmed();
    expect(queryDraftBlockers(doc)).toEqual([]);
    expect(queryPublishBlockers(doc)).toEqual([]);
    const markup = render(doc);
    expect(markup).toContain('data-blockers="0"');
    expect(markup).not.toContain("⚠");
  });
});
