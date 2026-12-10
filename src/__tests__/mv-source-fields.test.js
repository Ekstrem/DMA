import { describe, it, expect } from "vitest";
import { mvStateToDocument, detailToMvState, mvSourceFieldsOf, legacyOfView } from "../lib/mv-api.js";

/**
 * Пятый mrd:-SHA (9a23401) принёс `ViewDefinition.source_fields: Option<Map<String, Value>>`, тогда как
 * канон `$defs.viewDefinition.sourceFields` описывает СТРОКУ. Клиент, следующий канону, получал
 * `400 invalid type: string, expected a map`. Живая проверка стенда это подтвердила классом ошибки.
 *
 * Решение (как в Query): legacy-текст уходит в ПОЛЕ ДОКУМЕНТА `sourceFields` (объект, ключ `view:<tableName>`),
 * per-view `sourceFields` не отправляется вовсе. Канон при этом надо привести к одному виду — вопрос @AR.
 *
 * Что тест НЕ проверяет: живое сохранение MV (ждёт пересборки/переимпорта MV @DO).
 */
const view = (over = {}) => ({
  _id: "v1",
  tableName: "chat_sessions",
  type: "Основная",
  queryApi: "GET /api/v1/chat/{id}",
  readModelClass: "ChatSessionReadModel",
  columns: [
    { _id: "c1", column: "id", dbType: "uuid", source: "ChatSessionCreated.id", queryDto: "id" },
    { _id: "c2", column: "status", dbType: "text", source: "", queryDto: "status" }, // частичная → legacy
  ],
  projections: [
    { _id: "p1", event: "RequestDequeued", action: "UPDATE", affected: "status='InProgress'" },
  ],
  indexes: [{ _id: "i1", text: "PK: id" }],
  _indexDefinitions: [{ name: "pk_chat_sessions", kind: "PrimaryKey", columns: ["id"] }],
  ...over,
});

const state = (over = {}) => ({ _id: "doc", contextName: "Chat", views: [view()], ...over });

describe("MV: legacy-текст — в документный sourceFields (объект), не в per-view", () => {
  it("в документе sourceFields — объект с ключом view:<tableName>; у view поля sourceFields нет", () => {
    const doc = mvStateToDocument(state());
    expect(doc.sourceFields).toEqual({ "view:chat_sessions": expect.stringContaining("column: column=status") });
    expect(doc.sourceFields["view:chat_sessions"]).toContain("projection RequestDequeued#UPDATE affected: status='InProgress'");
    expect("sourceFields" in doc.views[0]).toBe(false);
  });

  it("legacyOfView собирает только частичные колонки и исходный affected", () => {
    const lines = legacyOfView(view());
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^column: /);
    expect(lines[1]).toMatch(/^projection /);
  });

  it("нет legacy-текста — нет поля sourceFields вовсе (не отправляем пустой объект)", () => {
    const clean = view({ columns: [{ _id: "c", column: "id", dbType: "uuid", source: "E.id", queryDto: "id" }], projections: [] });
    expect(mvSourceFieldsOf(state({ views: [clean] }))).toEqual({});
    expect("sourceFields" in mvStateToDocument(state({ views: [clean] }))).toBe(false);
  });

  it("две View → два ключа; ключи не зависят от порядка", () => {
    const a = view();
    const b = view({ _id: "v2", tableName: "chat_messages", columns: [{ _id: "c9", column: "text", dbType: "text", source: "", queryDto: "text" }], projections: [] });
    const map = mvSourceFieldsOf(state({ views: [b, a] }));
    expect(Object.keys(map).sort()).toEqual(["view:chat_messages", "view:chat_sessions"]);
  });

  it("roundtrip: документ с объектным sourceFields → форма восстанавливает частичную колонку и affected", () => {
    const back = detailToMvState({
      materializedViewId: "id", designId: "d", version: 1, status: "Draft", contextName: "Chat",
      sourceFields: { "view:chat_sessions": "column: column=status, dbType=text, queryDto=status\nprojection RequestDequeued#UPDATE affected: status='InProgress'" },
      views: [{ viewKey: "chat-sessions", tableName: "chat_sessions", type: "Основная", queryApi: "", readModelClass: "", columns: [{ column: "id", dbType: "uuid", source: "E.id", queryDto: "id" }], projections: [{ event: "RequestDequeued", action: "UPDATE", affected: [] }] }],
    });
    const v = back.views[0];
    expect(v.columns.some((c) => c.column === "status")).toBe(true);
    expect(v.projections[0].affected).toBe("status='InProgress'");
  });

  it("старый документ со строковым sourceFields уровня View ещё читается (совместимость)", () => {
    const back = detailToMvState({
      materializedViewId: "id", designId: "d", version: 1, status: "Draft", contextName: "Chat",
      views: [{ viewKey: "k", tableName: "t", type: "Основная", queryApi: "", readModelClass: "", columns: [], projections: [], sourceFields: "column: column=a, dbType=int" }],
    });
    expect(back.views[0].columns.some((c) => c.column === "a")).toBe(true);
  });
});
