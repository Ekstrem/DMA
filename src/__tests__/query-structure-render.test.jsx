import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import QueryApiCanvas from "../canvases/QueryApiCanvas.jsx";
import { initQuery } from "../lib/schema.js";
import { queryPublishBlockers } from "../lib/query-api.js";

/**
 * FE-015 (RENDER): секции структуры Response DTO и канонических endpoints реально рисуются,
 * а Publish-блокеры считаются из формы. Проверка — по разметке (то, что видит человек), не grep по исходнику.
 *
 * Что тест НЕ проверяет: клики/ввод (это e2e @TE), живой Publish (прогон §8 после 5-го SHA).
 */
const withStructure = () => {
  const q = initQuery();
  q.contextName = "Probe";
  q.endpoints = [{ _id: "ep", method: "GET", uri: "/api/v1/probe", description: "Список", responseDto: "ProbeItem", mvSource: "probe_view" }];
  q.responseDtos = [{
    _id: "d1", name: "ProbeItem", fields: "",
    _fields: [{ _id: "f1", name: "id", type: "Uuid", sourceColumn: "probe_view.id", computedExpression: "" }],
    _isList: true,
    _pagination: { page: 1, pageSize: 20, total: 0, sort: "probe_view.id:asc" },
  }];
  q.consumers = [{ _id: "c1", consumer: "UI", endpoints: "", _endpoints: [{ _id: "e1", uri: "/api/v1/probe" }], purpose: "Список" }];
  return q;
};

describe("FE-015: форма Query показывает структуру DTO и endpoints потребителей", () => {
  it("секции и поля структуры присутствуют в разметке", () => {
    const markup = renderToStaticMarkup(<QueryApiCanvas data={withStructure()} setData={() => {}} />);
    for (const marker of ["Структура Response DTO", "Потребители → endpoints", "Поле DTO", "Источник MV", "Или вычисление", "+ endpoint", "список (list)"]) {
      expect(markup, `нет: ${marker}`).toContain(marker);
    }
    // значения из документа попадают в поля ввода
    expect(markup).toContain('value="probe_view.id"');
    expect(markup).toContain('value="/api/v1/probe"');
    expect(markup).toContain('value="ProbeItem"');
  });

  it("без подтверждённой структуры форма честно говорит, что Publish будет заблокирован", () => {
    const empty = initQuery();
    empty.responseDtos = [{ _id: "d", name: "Empty", fields: "", _fields: [], _isList: false }];
    const markup = renderToStaticMarkup(<QueryApiCanvas data={empty} setData={() => {}} />);
    expect(markup).toContain("Структура не подтверждена");
  });

  it("блокеры формы: подтверждённая структура → пусто; без полей → Publish заблокирован", () => {
    expect(queryPublishBlockers(withStructure())).toEqual([]);
    const empty = initQuery();
    empty.responseDtos = [{ _id: "d", name: "Empty", fields: "", _fields: [], _isList: false }];
    expect(queryPublishBlockers(empty).join(" | ")).toMatch(/has no fields|at least one Consumer/);
  });
});
