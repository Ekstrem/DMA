import { describe, it, expect } from "vitest";
import { mvStateToDocument, detailToMvState, legacyOfView } from "../lib/mv-api.js";

/**
 * MV legacy-текст: КАНОН И DTO СОГЛАСОВАНЫ — `viewDefinition.sourceFields` СТРОКОЙ
 * (пятый mrd:-SHA + правка @MRD c465ca6 «align materialized sourceFields with canonical schema»).
 * Клиент отправляет строку на уровне View; документный объект sourceFields НЕ отправляется,
 * но читается обратно для совместимости со старыми документами.
 *
 * Что тест НЕ проверяет: живое сохранение на стенде (проверяется прогоном в браузере после выкатки).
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
  projections: [{ _id: "p1", event: "RequestDequeued", action: "UPDATE", affected: "status='InProgress'" }],
  indexes: [{ _id: "i1", text: "PK: id" }],
  _indexDefinitions: [{ name: "pk_chat_sessions", kind: "PrimaryKey", columns: ["id"] }],
  ...over,
});

const state = (over = {}) => ({ _id: "doc", contextName: "Chat", views: [view()], ...over });

describe("MV: legacy-текст — viewDefinition.sourceFields СТРОКОЙ (канон = DTO)", () => {
  it("у View строка с частичной колонкой и исходным affected; документного объекта нет", () => {
    const doc = mvStateToDocument(state());
    const v = doc.views[0];
    expect(typeof v.sourceFields).toBe("string");
    expect(v.sourceFields).toContain("column: column=status");
    expect(v.sourceFields).toContain("projection RequestDequeued#UPDATE affected: status='InProgress'");
    expect("sourceFields" in doc).toBe(false); // документный объект не отправляем
  });

  it("legacyOfView собирает только частичные колонки и исходный affected", () => {
    const lines = legacyOfView(view());
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^column: /);
    expect(lines[1]).toMatch(/^projection /);
  });

  it("нет legacy-текста — поля sourceFields у View нет вовсе (пустую строку не отправляем)", () => {
    const clean = view({ columns: [{ _id: "c", column: "id", dbType: "uuid", source: "E.id", queryDto: "id" }], projections: [] });
    const doc = mvStateToDocument(state({ views: [clean] }));
    expect("sourceFields" in doc.views[0]).toBe(false);
  });

  it("roundtrip: серверный документ со строкой sourceFields → форма восстанавливает частичную колонку и affected", () => {
    const back = detailToMvState({
      materializedViewId: "id", designId: "d", version: 1, status: "Draft", contextName: "Chat",
      views: [{
        viewKey: "chat-sessions", tableName: "chat_sessions", type: "Основная", queryApi: "", readModelClass: "",
        columns: [{ column: "id", dbType: "uuid", source: "E.id", queryDto: "id" }],
        projections: [{ event: "RequestDequeued", action: "UPDATE", affected: [] }],
        sourceFields: "column: column=status, dbType=text, queryDto=status\nprojection RequestDequeued#UPDATE affected: status='InProgress'",
      }],
    });
    const v = back.views[0];
    expect(v.columns.some((c) => c.column === "status")).toBe(true);
    expect(v.projections[0].affected).toBe("status='InProgress'");
  });

  it("старый документ с ДОКУМЕНТНЫМ объектом sourceFields ещё читается (совместимость)", () => {
    const back = detailToMvState({
      materializedViewId: "id", designId: "d", version: 1, status: "Draft", contextName: "Chat",
      sourceFields: { "view:t": "column: column=a, dbType=int" },
      views: [{ viewKey: "k", tableName: "t", type: "Основная", queryApi: "", readModelClass: "", columns: [], projections: [] }],
    });
    expect(back.views[0].columns.some((c) => c.column === "a")).toBe(true);
  });
});
