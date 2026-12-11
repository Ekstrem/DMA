import { describe, it, expect } from "vitest";
import { detailToAggState, aggStateToDocument } from "../lib/agg-api.js";

/**
 * 2026-12-11, @AR ceaba0bd / живой GET: канонический Message (Draft v3) на стенде теперь несёт VO с
 * КАНОНИЧЕСКИМИ атрибутами: attributes: [{name, type, required, cardinality}], БЕЗ sourceProps
 * (миграция b852a77 подтвердила структуру по 03-ddd). Вопрос: теряет ли клиент эти атрибуты при чтении.
 * Форма клиента держит атрибуты текстом в props («product: string») и структурно в attributes[].
 */
const LIVE_MESSAGE = {
  aggregateDesignId: "49afd4fc", designId: "d", version: 3, status: "Draft", name: "Message",
  valueObjects: [
    { name: "Message", isRoot: true, attributes: [{ name: "product", type: "string", required: true, cardinality: "1" }, { name: "role", type: "string", required: true, cardinality: "1" }, { name: "timestamp", type: "long", required: true, cardinality: "1" }] },
    { name: "Addressee", isRoot: false, attributes: [{ name: "items[].product", type: "string", required: true, cardinality: "1..n" }] },
  ],
  transitions: [{ from: "New", command: "SendMessage", to: "Sent" }],
  invariants: [], policies: [], commands: [], events: [],
};

describe("ADC из сервиса: канонические attributes[] → карточки вкладки 2", () => {
  it("VO без sourceProps, но с attributes[]: атрибуты попадают в форму, а не теряются", () => {
    const st = detailToAggState(LIVE_MESSAGE);
    const root = st.valueObjects[0];
    expect(root.name).toBe("Message");
    expect(root.isRoot).toBe("Да");
    expect(root.attributes.map((a) => [a.name, a.type])).toEqual([["product", "string"], ["role", "string"], ["timestamp", "long"]]);
    expect(root.props).toContain("product: string"); // текст для карточки и для обратной отправки
  });

  it("карточки не пустые: у каждого VO свои атрибуты, а не только у корня", () => {
    const st = detailToAggState(LIVE_MESSAGE);
    expect(st.valueObjects).toHaveLength(2);
    expect(st.valueObjects[1].attributes[0]).toMatchObject({ name: "items[].product", type: "string" });
  });

  it("переходы читаются", () => {
    expect(detailToAggState(LIVE_MESSAGE).transitions[0]).toMatchObject({ from: "New", command: "SendMessage", to: "Sent" });
  });

  it("ROUNDTRIP (граница, честно): при обратной отправке каноническая структура разрешается в текст sourceProps", () => {
    const doc = aggStateToDocument(detailToAggState(LIVE_MESSAGE));
    const root = doc.valueObjects[0];
    // что уйдёт на сервер: имя + isRoot + текст; attributes[] не передаются (канон e470a14a: структуру подтверждает человек)
    expect(root.sourceProps).toBe("product: string, role: string, timestamp: long");
    expect("attributes" in root).toBe(false);
    // ГРАНИЦА: required/cardinality в текст не входят → при Save они НЕ переносятся. Это не потеря данных
    // миграции (источник — 03-ddd), но повторное подтверждение структуры человеком после Save потребуется.
    expect(root.sourceProps).not.toContain("required");
  });
});
