import { describe, it, expect } from "vitest";
import { initQuery } from "../lib/schema.js";
import { queryDraftBlockers, queryPublishBlockers, queryStateToDocument } from "../lib/query-api.js";

/**
 * Живой прогон 2026-12-10 нашёл два расхождения формы с сервисом, которых блокеры не видели:
 * (1) `apiVersion` по умолчанию был «1» → сервис: «malformed identity» (нужен SemVer);
 * (2) legacy-текст уходил в `responseDtos[].sourceFields` / `consumers[].sourceFields` — в каноне поля нет
 *     на уровне DTO (`additionalProperties: false`), а `consumerDefinition.sourceFields` описано строкой
 *     при DTO-map (`SourceFields = BTreeMap<String, Value>`) → 400 `invalid type: string, expected a map`.
 * Оба правила закрыты здесь: identity проверяется блокерами, текст уходит в ДОКУМЕНТНЫЙ `sourceFields`.
 *
 * Что тест НЕ проверяет: живой Publish (после 5-го SHA) и ввод в браузере (e2e @TE).
 */
const full = () => {
  const q = initQuery();
  q.contextName = "Probe";
  q.version = "1.0.0";
  q.endpoints = [{ _id: "e", method: "GET", uri: "/api/v1/probe", description: "d", responseDto: "ProbeItem", mvSource: "probe_view" }];
  q.responseDtos = [{ _id: "d", name: "ProbeItem", fields: '"id": Uuid ← MV: probe_view.id', _fields: [{ _id: "f", name: "id", type: "Uuid", sourceColumn: "probe_view.id", computedExpression: "" }], _isList: false }];
  q.consumers = [{ _id: "c", consumer: "UI", endpoints: "GET /api/v1/probe", _endpoints: [{ _id: "u", uri: "/api/v1/probe" }], purpose: "Список" }];
  return q;
};

describe("FE-015: identity формы и место legacy-текста (по факту живого прогона)", () => {
  it("apiVersion «1» — блокер Draft с понятной причиной; «1.0.0» — чисто", () => {
    const bad = full();
    bad.version = "1";
    expect(queryDraftBlockers(bad).join(" | ")).toMatch(/must be valid SemVer/);
    expect(queryDraftBlockers(full())).toEqual([]);
  });

  it("дефолт новой формы — валидный SemVer (иначе первое же сохранение падало бы)", () => {
    expect(initQuery().version).toBe("1.0.0");
  });

  it("пустой contextName — блокер Draft", () => {
    const q = full();
    q.contextName = "";
    expect(queryDraftBlockers(q).join(" | ")).toMatch(/contextName must contain/);
  });

  it("legacy-текст уходит в документный sourceFields; per-item sourceFields не отправляются", () => {
    const doc = queryStateToDocument(full());
    expect("sourceFields" in doc.responseDtos[0]).toBe(false);
    expect("sourceFields" in doc.consumers[0]).toBe(false);
    expect(doc.sourceFields).toEqual({
      "responseDto:ProbeItem": '"id": Uuid ← MV: probe_view.id',
      "consumer:UI.endpoints": "GET /api/v1/probe",
    });
  });

  it("негативный контроль: подтверждённая структура без текста не создаёт пустой sourceFields", () => {
    const q = full();
    q.responseDtos[0].fields = "";
    q.consumers[0].endpoints = "";
    const doc = queryStateToDocument(q);
    expect("sourceFields" in doc).toBe(false);
    expect(queryPublishBlockers(q)).toEqual([]); // структура подтверждена, публикация разрешена
  });
});
