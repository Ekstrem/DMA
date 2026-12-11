import { describe, it, expect } from "vitest";
import { initQuery } from "../lib/schema.js";
import { queryStateToDocument, queryDraftReasons, queryDraftBlockers } from "../lib/query-api.js";

/**
 * 2026-12-11, @AR 5ca54011: «string-форма sourceFields не проходит вовсе → 400; @FE этот случай не проверял».
 * Разобрано живыми пробами (8 тел): строка ПРОХОДИТ (200); 400 даёт consumer, ссылающийся на endpoint,
 * которого нет в документе. Этот тест фиксирует: клиент блокирует такой consumer ДО отправки —
 * с той же причиной, что и сервис, — и что sourceFields-строка сама по себе блокером не является.
 */
describe("FE-015: consumer → неизвестный endpoint блокируется до отправки; sourceFields-строка — не блокер", () => {
  const base = () => {
    const q = initQuery();
    q.contextName = "Соматика — минутные точки (SomaticSeries)";
    q.version = "1.0.0";
    return q;
  };

  it("случай B @AR: consumer ссылается на endpoint, которого нет в документе → блокер Save с точной причиной", () => {
    const q = base();
    q.endpoints = [];
    q.responseDtos = [];
    q.consumers = [{ _id: "c", consumer: "UI", purpose: "p", endpoints: "GET /x", _endpoints: [{ _id: "e", uri: "GET /x" }] }];
    const doc = queryStateToDocument(q);
    // та же причина, что сервис выдаёт как «malformed identity, route, …» — но понятным текстом и без сети
    expect(queryDraftReasons(doc)).toEqual(["consumer 'UI' references unknown GET endpoint 'GET /x'"]);
    expect(queryDraftBlockers(q).join(" | ")).toMatch(/references unknown GET endpoint 'GET \/x'/);
  });

  it("строка sourceFields при валидном consumer → НИ ОДНОГО блокера (соответствует живому 200, случай F)", () => {
    const q = base();
    q.endpoints = [{ _id: "e1", method: "GET", uri: "/api/v1/FE015ui", description: "d", responseDto: "ProbeItem", mvSource: "fe015_view" }];
    q.responseDtos = [{ _id: "d1", name: "ProbeItem", fields: "", _fields: [{ _id: "f", name: "id", type: "Guid", sourceColumn: "fe015_view.id", computedExpression: "" }] }];
    q.consumers = [{ _id: "c", consumer: "UI", purpose: "p", endpoints: "/api/v1/FE015ui", _endpoints: [{ _id: "e", uri: "/api/v1/FE015ui" }] }];
    const doc = queryStateToDocument(q);
    expect(doc.consumers[0].sourceFields).toBe("/api/v1/FE015ui"); // строка уходит
    expect(queryDraftReasons(doc)).toEqual([]);
    expect(queryDraftBlockers(q)).toEqual([]);
  });

  it("строка sourceFields при НЕвалидном consumer не «спасает» и не маскирует — блокер остаётся (случай H: 400)", () => {
    const q = base();
    q.endpoints = [];
    q.responseDtos = [];
    q.consumers = [{ _id: "c", consumer: "UI", purpose: "p", endpoints: "GET /x", _endpoints: [{ _id: "e", uri: "GET /x" }] }];
    const doc = queryStateToDocument(q);
    expect(doc.consumers[0].sourceFields).toBe("GET /x");
    expect(queryDraftReasons(doc)).toHaveLength(1);
  });
});
