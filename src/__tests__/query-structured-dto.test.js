import { describe, it, expect } from "vitest";
import {
  QUERY_FIELD_TYPES,
  structuredFieldsOf,
  queryStateToDocument,
  detailToQueryState,
  queryDraftBlockers,
  queryPublishBlockers,
} from "../lib/query-api.js";

/**
 * FE-015 — структура Response DTO и канонические endpoints потребителей (решение @AR 7366dec1).
 * Правила взяты из сервиса (query-api-domain/src/validation.rs @ c97b4c4), проверены живым зондом:
 * подтверждённая структура → Start 200 → Publish 200; структура не подтверждена → Publish 400.
 *
 * Что тест НЕ проверяет: сеть/Gravitee и живой Publish (это отдельный прогон §8), качество данных
 * в документах 03-ddd; проверяется маппинг формы в DTO и зеркало сервисных правил в блокерах.
 */
const dto = (over = {}) => ({
  _id: "d1",
  name: "ProbeItem",
  fields: "",
  _fields: [{ _id: "f1", name: "id", type: "Uuid", sourceColumn: "probe_view.id", computedExpression: "" }],
  _isList: false,
  _pagination: { page: 1, pageSize: 20, total: 0, sort: "probe_view.id:asc" },
  ...over,
});

const consumer = (over = {}) => ({ _id: "c1", consumer: "UI", endpoints: "", _endpoints: [{ _id: "e1", uri: "/api/v1/probe" }], purpose: "Список", ...over });

const state = (over = {}) => ({
  contextName: "Probe",
  version: "1.0.0",
  endpoints: [{ _id: "ep1", method: "GET", uri: "/api/v1/probe", description: "Список", responseDto: "ProbeItem", mvSource: "probe_view" }],
  responseDtos: [dto()],
  consumers: [consumer()],
  ...over,
});

describe("К1: маппинг подтверждённой структуры в DTO (структуру задаёт человек)", () => {
  it("поля идут в canonical fields[]; свободный текст остаётся в sourceFields и структуры не порождает", () => {
    const doc = queryStateToDocument(state({ responseDtos: [dto({ fields: '"id": Uuid ← MV: probe_view.id' })] }));
    expect(doc.responseDtos[0].fields).toEqual([{ name: "id", type: "Uuid", sourceColumn: "probe_view.id" }]);
    expect(doc.sourceFields['responseDto:ProbeItem']).toBe('"id": Uuid ← MV: probe_view.id');
  });

  it("list-DTO получает isList, items: [] (валидная пустая страница) и пагинацию; detail-DTO — нет", () => {
    const listDoc = queryStateToDocument(state({ responseDtos: [dto({ _isList: true })] }));
    expect(listDoc.responseDtos[0]).toMatchObject({ isList: true, items: [], pagination: { page: 1, pageSize: 20, total: 0, sort: "probe_view.id:asc" } });
    const detailDoc = queryStateToDocument(state());
    expect(detailDoc.responseDtos[0]).not.toHaveProperty("isList");
    expect(detailDoc.responseDtos[0]).not.toHaveProperty("pagination");
  });

  it("computedExpression без sourceColumn допустим и уходит как есть; пустая строка не отправляется", () => {
    const doc = queryStateToDocument(state({
      responseDtos: [dto({ _fields: [
        { _id: "f1", name: "total", type: "Int64", sourceColumn: "", computedExpression: "sum(probe_view.amount)" },
        { _id: "f2", name: "", type: "Uuid", sourceColumn: "probe_view.id", computedExpression: "" },
      ] })],
    }));
    expect(doc.responseDtos[0].fields).toEqual([{ name: "total", type: "Int64", computedExpression: "sum(probe_view.amount)" }]);
  });

  it("endpoints потребителя берутся ТОЛЬКО из явных строк — сплит свободного текста запрещён; текст — строкой в sourceFields", () => {
    const doc = queryStateToDocument(state({ consumers: [consumer({ endpoints: "/api/v1/probe, /api/v1/other" })] }));
    expect(doc.consumers[0].endpoints).toEqual(["/api/v1/probe"]);
    // сплит запрещён (6cca7d9e), но сам текст сохраняется строкой у потребителя (норма 67f73675, DTO 0fff904)
    expect(doc.consumers[0].sourceFields).toBe("/api/v1/probe, /api/v1/other");
    expect("consumer:UI.endpoints" in (doc.sourceFields ?? {})).toBe(false);
  });

  it("roundtrip: сервисный документ → форма → документ без потерь", () => {
    const api = {
      contextName: "Probe", apiVersion: "1.0.0",
      endpoints: [{ method: "GET", uri: "/api/v1/probe", description: "Список", responseDto: "ProbeItem", mvSource: "probe_view" }],
      responseDtos: [{ name: "ProbeItem", fields: [{ name: "id", type: "Uuid", sourceColumn: "probe_view.id" }], isList: true, items: [], pagination: { page: 1, pageSize: 20, total: 0, sort: "probe_view.id:asc" } }],
      consumers: [{ consumer: "UI", endpoints: ["/api/v1/probe"], purpose: "Список" }],
    };
    const doc = queryStateToDocument(detailToQueryState(api));
    expect(doc.responseDtos[0]).toMatchObject({ isList: true, items: [], pagination: { page: 1, pageSize: 20, total: 0, sort: "probe_view.id:asc" } });
    expect(doc.responseDtos[0].fields).toEqual([{ name: "id", type: "Uuid", sourceColumn: "probe_view.id" }]);
    expect(doc.consumers[0].endpoints).toEqual(["/api/v1/probe"]);
  });

  it("типы полей — enum сервиса (без fallback)", () => {
    expect(QUERY_FIELD_TYPES).toEqual(["String", "Int32", "Int64", "Number", "Boolean", "Uuid", "DateTime", "Array", "Object"]);
    expect(structuredFieldsOf({ _fields: [{ name: "x", type: "Unknown", sourceColumn: "t.x" }] })[0].type).toBe("Unknown"); // не подменяем: сервис ответит 400
  });
});

describe("К2: Draft-блокеры повторяют сервисные правила (иначе Start вернёт общий 400)", () => {
  const ok = state();
  it("полностью подтверждённый документ не имеет блокеров ни для Save, ни для Publish", () => {
    expect(queryDraftBlockers(ok)).toEqual([]);
    expect(queryPublishBlockers(ok)).toEqual([]);
  });

  const cases = [
    ["URI не начинается с /api/v", state({ endpoints: [{ _id: "e", method: "GET", uri: "/probe", description: "d", responseDto: "ProbeItem", mvSource: "probe_view" }] }), /URI '\/probe' is invalid/],
    ["URI с пробелом", state({ endpoints: [{ _id: "e", method: "GET", uri: "/api/v1/pro be", description: "d", responseDto: "ProbeItem", mvSource: "probe_view" }] }), /is invalid/],
    ["у эндпоинта нет mvSource", state({ endpoints: [{ _id: "e", method: "GET", uri: "/api/v1/probe", description: "d", responseDto: "ProbeItem", mvSource: "" }] }), /requires description, responseDto and mvSource/],
    ["дубль маршрута", state({ endpoints: [{ _id: "e1", method: "GET", uri: "/api/v1/probe", description: "d", responseDto: "ProbeItem", mvSource: "probe_view" }, { _id: "e2", method: "GET", uri: "/api/v1/probe", description: "d2", responseDto: "ProbeItem", mvSource: "probe_view" }] }), /duplicate GET route/],
    ["у поля нет ни sourceColumn, ни computedExpression", state({ responseDtos: [dto({ _fields: [{ _id: "f", name: "id", type: "Uuid", sourceColumn: "", computedExpression: "" }] })] }), /has no MV source/],
    ["sourceColumn не вида table.column", state({ responseDtos: [dto({ _fields: [{ _id: "f", name: "id", type: "Uuid", sourceColumn: "probe_view", computedExpression: "" }] })] }), /sourceColumn must be table.column/],
    ["поле из чужой MV (не mvSource эндпоинта)", state({ responseDtos: [dto({ _fields: [{ _id: "f", name: "id", type: "Uuid", sourceColumn: "other.id", computedExpression: "" }] })] }), /is not sourced from endpoint MV 'probe_view'/],
    ["list-DTO с неверной пагинацией (page 0)", state({ responseDtos: [dto({ _isList: true, _pagination: { page: 0, pageSize: 20, total: 0, sort: "probe_view.id:asc" } })] }), /invalid 1-based pagination\/sort/],
    ["list-DTO с pageSize > 100", state({ responseDtos: [dto({ _isList: true, _pagination: { page: 1, pageSize: 101, total: 0, sort: "probe_view.id:asc" } })] }), /invalid 1-based pagination\/sort/],
    ["list-DTO без направления сортировки", state({ responseDtos: [dto({ _isList: true, _pagination: { page: 1, pageSize: 20, total: 0, sort: "probe_view.id" } })] }), /invalid 1-based pagination\/sort/],
    ["потребитель ссылается на необъявленный endpoint", state({ consumers: [consumer({ _endpoints: [{ _id: "e", uri: "/api/v1/ghost" }] })] }), /references unknown GET endpoint/],
    ["эндпоинт ссылается на необъявленный DTO", state({ endpoints: [{ _id: "e", method: "GET", uri: "/api/v1/probe", description: "d", responseDto: "Ghost", mvSource: "probe_view" }] }), /references unknown responseDto/],
  ];

  for (const [name, s, re] of cases) {
    it(`Draft: ${name} → блокер`, () => {
      expect(queryDraftBlockers(s).join(" | ")).toMatch(re);
    });
  }
});

describe("К3: Publish-блокеры — требования полноты (публикация без структуры не проходит)", () => {
  it("негативный контроль: документ без подтверждённых полей НЕ публикуется", () => {
    const s = state({ responseDtos: [dto({ _fields: [] })] });
    expect(queryDraftBlockers(s)).toEqual([]); // Draft сервис допускает
    expect(queryPublishBlockers(s).join(" | ")).toMatch(/DTO 'ProbeItem' has no fields/);
  });

  it("потребитель без purpose/endpoints блокирует Publish", () => {
    const s = state({ consumers: [consumer({ purpose: "", _endpoints: [] })] });
    expect(queryPublishBlockers(s).join(" | ")).toMatch(/requires purpose and endpoints/);
  });

  it("эндпоинт без потребителя блокирует Publish", () => {
    const s = state({ consumers: [] });
    expect(queryPublishBlockers(s).join(" | ")).toMatch(/publication requires at least one Consumer, Endpoint and Response DTO/);
  });

  it("пустой документ: Publish невозможен, Draft — без блокеров правил структуры", () => {
    const s = state({ endpoints: [], responseDtos: [], consumers: [] });
    expect(queryDraftBlockers(s)).toEqual([]);
    expect(queryPublishBlockers(s).join(" | ")).toMatch(/at least one Consumer, Endpoint and Response DTO/);
  });
});
