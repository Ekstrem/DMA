import { describe, it, expect } from "vitest";
import { initQuery } from "../lib/schema.js";
import { queryDraftBlockers, queryPublishBlockers, queryStateToDocument, detailToQueryState } from "../lib/query-api.js";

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

  it("legacy-текст: DTO — в документный sourceFields, потребитель — СТРОКОЙ в своём sourceFields (норма @AR 67f73675)", () => {
    const doc = queryStateToDocument(full());
    expect("sourceFields" in doc.responseDtos[0]).toBe(false); // per-DTO в каноне нет
    expect(typeof doc.consumers[0].sourceFields).toBe("string"); // per-consumer: канон = DTO (0fff904)
    expect(doc.sourceFields).toEqual({
      "responseDto:ProbeItem": '"id": Uuid ← MV: probe_view.id',
    });
  });

  it("негативный контроль: подтверждённая структура без текста не создаёт пустой sourceFields", () => {
    const q = full();
    q.responseDtos[0].fields = "";
    q.consumers[0].endpoints = "";
    const doc = queryStateToDocument(q);
    expect("sourceFields" in doc).toBe(false);
    expect("sourceFields" in doc.consumers[0]).toBe(false); // пустая строка потребителя не отправляется
    expect(queryPublishBlockers(q)).toEqual([]); // структура подтверждена, публикация разрешена
  });

  it("чтение: строка потребителя восстанавливается из consumers[].sourceFields; старый документный map — тоже", () => {
    const fresh = detailToQueryState({
      queryApiId: "q", designId: "d", version: 1, status: "Draft", contextName: "C", apiVersion: "1.0.0",
      endpoints: [], responseDtos: [],
      consumers: [{ consumer: "UI", endpoints: [], purpose: "", sourceFields: "GET /a, GET /b" }],
    });
    expect(fresh.consumers[0].endpoints).toBe("GET /a, GET /b");

    const old = detailToQueryState({
      queryApiId: "q", designId: "d", version: 1, status: "Draft", contextName: "C", apiVersion: "1.0.0",
      endpoints: [], responseDtos: [],
      sourceFields: { "consumer:UI.endpoints": "GET /old" },
      consumers: [{ consumer: "UI", endpoints: [], purpose: "" }],
    });
    expect(old.consumers[0].endpoints).toBe("GET /old"); // документы, записанные до 0fff904, не теряются
  });

  it("чтение: канонические endpoints приоритетнее текста — подтверждённая структура не подменяется", () => {
    const st = detailToQueryState({
      queryApiId: "q", designId: "d", version: 1, status: "Draft", contextName: "C", apiVersion: "1.0.0",
      endpoints: [], responseDtos: [],
      consumers: [{ consumer: "UI", endpoints: ["GET /confirmed"], purpose: "", sourceFields: "GET /stale text" }],
    });
    expect(st.consumers[0].endpoints).toBe("GET /confirmed");
  });
});
