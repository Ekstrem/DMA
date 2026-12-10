import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * FE-005 этап 1 — Materialized Views Canvas по 3-command-api.md 0.1, 4-query-api.md 0.1, materialized-views.schema.json (мок).
 * Каждый тест = пункт «Критерии приёмки → Этап 1» карточки FE-005.
 */

import {
  mvStateToDocument, viewToDefinition, detailToMvState, executeMvCommand, saveMaterializedView,
  listMaterializedViews, listByDesignMv, getByDesignViewKey, getMaterializedView,
  materializedViewOpenApi, materializedViewMarkdown, resetMockMv, indexDefinitionOf,
  AFFECTED_MAPPING, PARTIAL_COLUMN_MAPPING, VIEW_KEY_MODE, VIEW_TYPES, PROJECTION_ACTIONS,
} from "../lib/mv-api";

const DESIGN = "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20";
const DESIGN2 = "11111111-1111-4111-8111-111111111111";

function fullMv(over = {}) {
  return {
    _id: "local",
    contextName: "Chat",
    views: [
      {
        _id: "v1",
        tableName: "chat_sessions",
        type: "Основная",
        queryApi: "GET /api/v1/chat/{id}",
        readModelClass: "ChatSessionReadModel",
        columns: [
          { _id: "c1", column: "id", dbType: "uuid", source: "ChatSessionCreated.AggregateId", queryDto: "id" },
          { _id: "c2", column: "user_id", dbType: "uuid", source: "ChatSessionCreated.UserId", queryDto: "userId" },
          { _id: "c3", column: "status", dbType: "text", source: "", queryDto: "status" }, // частичная
          { _id: "blank", column: "", dbType: "", source: "", queryDto: "" },
        ],
        projections: [
          { _id: "p1", event: "ChatSessionCreated", action: "INSERT", affected: "id, user_id" },
          { _id: "p2", event: "SessionEnded", action: "UPDATE", affected: "status" },
        ],
        indexes: [{ _id: "i1", text: "PK: id" }, { _id: "i2", text: "IX_user_id: user_id" }],
      },
      {
        _id: "v2",
        tableName: "chat_messages",
        type: "Append-only",
        queryApi: "GET /api/v1/chat/{id}/messages",
        readModelClass: "ChatMessageReadModel",
        columns: [{ _id: "m1", column: "id", dbType: "uuid", source: "MessageAppended.AggregateId", queryDto: "id" }],
        projections: [{ _id: "mp", event: "MessageAppended", action: "INSERT", affected: "id" }],
        indexes: [{ _id: "mi", text: "PK: id" }],
      },
    ],
    ...over,
  };
}

const Opts = (over = {}) => ({ designId: DESIGN, writeEnabled: true, ...over });

/** Документ, полный по канону Publish (test-acceptance §3.5): PK + queryContract + каждый filter/sort покрыт индексом. */
const QC = { filters: [{ field: "userId", column: "user_id", operator: "Eq" }], sort: [{ field: "createdAt", column: "created_at", direction: "DESC" }], pagination: { defaultPageSize: 20, maxPageSize: 100 } };
function publishableMv(over = {}) {
  const mv = fullMv(over);
  mv.views = mv.views.map((v) => ({
    ...v,
    indexes: [...v.indexes, { _id: `pk_${v._id}`, text: "PK: id" }],
    _queryContract: QC,
    _indexDefinitions: [
      { name: `PK_${v.tableName}`, kind: "PrimaryKey", columns: ["id"] },
      { name: `IX_${v.tableName}_user_id`, kind: "Filter", columns: ["user_id"] },
      { name: `IX_${v.tableName}_created_at`, kind: "Sort", columns: ["created_at"] },
    ],
  }));
  return mv;
}

beforeEach(() => resetMockMv());

describe("К1: выбор существующего не вызывает Start; новая View добавляется через Save того же документа", () => {
  it("Start → Draft v1 с materializedViewId, identity = designId (один документ на дизайн)", async () => {
    const { next, response } = await saveMaterializedView(fullMv(), Opts());
    expect(response).toMatchObject({ designId: DESIGN, version: 1, status: "Draft", result: "Success", isSuccess: true });
    expect(response.materializedViewId).toMatch(/^[0-9a-f-]{36}$/);
    expect(next._apiId).toBe(response.materializedViewId);
  });

  it("чтение (by-design, by-design/{viewKey}, get) не создаёт документов", async () => {
    await saveMaterializedView(fullMv(), Opts());
    const before = (await listMaterializedViews({ designId: DESIGN })).total;
    await listByDesignMv(DESIGN);
    await getByDesignViewKey(DESIGN, "chat-sessions");
    expect((await listMaterializedViews({ designId: DESIGN })).total).toBe(before);
  });

  it("новая View добавляется Save того же документа (без Start): тот же materializedViewId, версия растёт", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    const withNew = { ...a, views: [...a.views, { ...fullMv().views[1], _id: "v3", tableName: "chat_feedback", _viewKey: undefined }] };
    const b = (await saveMaterializedView(withNew, Opts())).next;
    expect(b._apiId).toBe(a._apiId);
    expect(b._apiVersion).toBe(2);
    expect((await listMaterializedViews({ designId: DESIGN })).total).toBe(1);
    expect((await getMaterializedView(a._apiId)).views).toHaveLength(3);
  });

  it("повторный Start того же designId → 409 (документ один)", async () => {
    await saveMaterializedView(fullMv(), Opts());
    await expect(saveMaterializedView(fullMv(), Opts())).rejects.toMatchObject({ status: 409 });
  });
});

describe("К2: by-design 0..N Views; duplicate designId+viewKey/tableName → 409; stale → 409", () => {
  it("by-design: 0 до Start; 1 документ с несколькими Views после; by-design/{viewKey} выбирает документ с этой View", async () => {
    expect(await listByDesignMv(DESIGN)).toEqual([]);
    await saveMaterializedView(fullMv(), Opts());
    const docs = await listByDesignMv(DESIGN);
    expect(docs).toHaveLength(1);
    expect(docs[0].views.map((v) => v.viewKey).sort()).toEqual(["chat-messages", "chat-sessions"]);
    expect(await getByDesignViewKey(DESIGN, "chat-sessions")).toHaveLength(1);
    expect(await getByDesignViewKey(DESIGN, "nope")).toEqual([]);
  });

  it("duplicate viewKey в документе → 400 с причиной (до 409-семантики identity)", async () => {
    const dup = fullMv();
    dup.views[1].tableName = "chat_sessions"; // тот же slug → тот же viewKey
    dup.views[1]._viewKey = "chat-sessions";
    await expect(saveMaterializedView(dup, Opts())).rejects.toMatchObject({ status: 400, reasons: expect.arrayContaining([expect.stringMatching(/duplicate viewKey/)]) });
  });

  it("duplicate tableName в документе → 400", async () => {
    const dup = fullMv();
    dup.views[1]._viewKey = "other-key";
    dup.views[1].tableName = "chat_sessions";
    await expect(saveMaterializedView(dup, Opts())).rejects.toMatchObject({ status: 400, reasons: expect.arrayContaining([expect.stringMatching(/duplicate tableName/)]) });
  });

  it("stale version → 409, документ не изменён", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    await executeMvCommand("save", { ...a, contextName: "Chat2" }, Opts());
    await expect(executeMvCommand("save", { ...a, contextName: "Chat2" }, Opts())).rejects.toMatchObject({ status: 409 });
    expect((await getMaterializedView(a._apiId)).version).toBe(2);
  });
});

describe("К3: все поля initMV()/emptyView() проходят roundtrip: колонки, проекции, индексы", () => {
  it("viewToDefinition: viewKey/tableName/type/queryApi/readModelClass, полные колонки, projections, индексы", () => {
    const def = viewToDefinition(fullMv().views[0]);
    expect("viewKey" in def).toBe(false); // без подтверждённого ключа клиент его не отправляет (вердикт 787cbadd)
    expect(def.tableName).toBe("chat_sessions");
    expect(def.type).toBe("Основная");
    expect(def.queryApi).toBe("GET /api/v1/chat/{id}");
    expect(def.readModelClass).toBe("ChatSessionReadModel");
    expect(def.columns).toEqual([
      { column: "id", dbType: "uuid", source: "ChatSessionCreated.AggregateId", queryDto: "id" },
      { column: "user_id", dbType: "uuid", source: "ChatSessionCreated.UserId", queryDto: "userId" },
    ]);
    expect(def.projections).toEqual([
      { event: "ChatSessionCreated", action: "INSERT", affected: [] },
      { event: "SessionEnded", action: "UPDATE", affected: [] },
    ]);
    expect(def.indexes).toEqual(["PK: id", "IX_user_id: user_id"]);
  });

  it("Start → Save → Load → detailToMvState восстанавливает initMV() тождественно (обе Views)", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    const back = detailToMvState(await getMaterializedView(a._apiId));
    expect(back.contextName).toBe("Chat");
    expect(back.views).toHaveLength(2);
    const v0 = back.views.find((v) => v.tableName === "chat_sessions");
    expect(v0).toMatchObject({ type: "Основная", queryApi: "GET /api/v1/chat/{id}", readModelClass: "ChatSessionReadModel" });
    expect(v0.columns.map((c) => c.column).sort()).toEqual(["id", "status", "user_id"]);
    expect(v0.columns.find((c) => c.column === "status")).toMatchObject({ dbType: "text", source: "", queryDto: "status" }); // частичная (без source) восстановлена из sourceFields
    expect(v0.projections[0]).toMatchObject({ event: "ChatSessionCreated", action: "INSERT", affected: "id, user_id" });
    expect(v0.indexes.map((i) => i.text)).toEqual(["PK: id", "IX_user_id: user_id"]);
    expect(mvStateToDocument(back)).toEqual(mvStateToDocument(fullMv()));
  });

  it("mvStateToDocument отбрасывает View без tableName; служебные _id/_viewKey не попадают в документ", () => {
    const doc = mvStateToDocument(fullMv({ views: [{ _id: "x", tableName: "", type: "", queryApi: "", readModelClass: "", columns: [], projections: [], indexes: [] }, fullMv().views[0]] }));
    expect(doc.views).toHaveLength(1);
    expect(JSON.stringify(doc)).not.toMatch(/"_id"|"_viewKey"|"_apiId"/);
  });
});

describe("К4: ViewType/ProjectionAction/DbType/Source не заменяются defaults; unknown → ошибка", () => {
  it("unknown ViewType → 400 (не подменяется на «Основная»)", async () => {
    const bad = fullMv();
    bad.views[0].type = "Мистическая";
    await expect(saveMaterializedView(bad, Opts())).rejects.toMatchObject({ status: 400, reasons: [/type 'Мистическая' is unknown/] });
  });

  it("unknown ProjectionAction → 400 (не подменяется на INSERT)", async () => {
    const bad = fullMv();
    bad.views[0].projections[0].action = "MERGE";
    await expect(saveMaterializedView(bad, Opts())).rejects.toMatchObject({ status: 400, reasons: [/action 'MERGE' is unknown/] });
  });

  it("пустой action/type не подменяются: передаются как есть (Start допускает Draft)", async () => {
    const draft = fullMv();
    draft.views[0].type = "";
    draft.views[0].projections[0].action = "";
    const { response } = await saveMaterializedView(draft, Opts());
    expect(response.status).toBe("Draft");
  });

  it("dbType/source — свободные строки, не из словаря: передаются как есть, без нормализации", () => {
    const def = viewToDefinition({ ...fullMv().views[0], columns: [{ _id: "c", column: "x", dbType: "WEIRD_TYPE", source: "some.formula()", queryDto: "x" }] });
    expect(def.columns[0]).toEqual({ column: "x", dbType: "WEIRD_TYPE", source: "some.formula()", queryDto: "x" });
  });

  it("enums модуля совпадают со схемой", () => {
    expect(VIEW_TYPES).toEqual(["Основная", "Специализированная", "Append-only", "Агрегированная", "Убывающая"]);
    expect(PROJECTION_ACTIONS).toEqual(["INSERT", "UPDATE", "DELETE", "UPSERT"]);
  });

  it("indexes → indexDefinitions только для явных префиксов PK:/UNIQUE:; IX_ и без префикса не преобразуются (вердикт AR 3bc1a7dd)", () => {
    const v = { ...fullMv().views[0], indexes: [{ _id: "a", text: "PK: id" }, { _id: "b", text: "UNIQUE: uq_session: session_id, user_id" }, { _id: "c", text: "IX_user_id: user_id" }, { _id: "d", text: "some_index_without_prefix" }] };
    const def = viewToDefinition(v);
    expect(def.indexes).toEqual(["PK: id", "UNIQUE: uq_session: session_id, user_id", "IX_user_id: user_id", "some_index_without_prefix"]); // текст дословно
    expect(def.indexDefinitions).toEqual([
      { name: "PK_chat_sessions", kind: "PrimaryKey", columns: ["id"] }, // имя без явного <name>: — по примеру схемы @AR: <ПРЕФИКС>_<tableName>
      { name: "uq_session", kind: "Unique", columns: ["session_id", "user_id"] },
    ]);
    expect(indexDefinitionOf("IX_user_id: user_id")).toBeNull();
    expect(indexDefinitionOf("plain")).toBeNull();
  });

  it("Draft без PK/UNIQUE проходит Start/SaveDraft; Publish без identity-индекса → 400 (вердикт AR 3bc1a7dd)", async () => {
    const noIdentity = fullMv({ views: [{ ...fullMv().views[0], indexes: [{ _id: "i", text: "IX_user_id: user_id" }] }] });
    const a = (await saveMaterializedView(noIdentity, Opts())).next;
    expect(a._apiStatus).toBe("Draft");
    const b = (await saveMaterializedView({ ...a, contextName: "Chat2" }, Opts())).next;
    expect(b._apiVersion).toBe(2); // Draft сохраняется без identity-индекса
    await expect(executeMvCommand("publish", b, Opts())).rejects.toMatchObject({ status: 400, reasons: expect.arrayContaining([expect.stringMatching(/requires a PK or UNIQUE index/)]) });
    // добавили PK → identity-индекс есть, но queryContract отсутствует → Publish всё ещё 400 (вердикт AR 1c7b88a6)
    const withPk = { ...b, views: b.views.map((v) => ({ ...v, indexes: [...v.indexes, { _id: "pk", text: "PK: id" }] })) };
    const c = (await saveMaterializedView(withPk, Opts())).next;
    await expect(executeMvCommand("publish", c, Opts())).rejects.toMatchObject({ status: 400, reasons: expect.arrayContaining([expect.stringMatching(/requires queryContract/)]) });
  });

  it("Publish MV: queryContract обязателен; каждый filter/sort покрыт indexDefinitions; всё выполнено → Published (85fadfb, §3.5)", async () => {
    const qc = { filters: [{ field: "userId", column: "user_id", operator: "Eq" }], sort: [{ field: "createdAt", column: "created_at", direction: "DESC" }], pagination: { defaultPageSize: 20, maxPageSize: 100 } };
    // PK + queryContract, но sort-колонка без индекса → 400
    const noSortIdx = fullMv({ views: [{ ...fullMv().views[0], indexes: [{ _id: "pk", text: "PK: id" }, { _id: "ix", text: "UNIQUE: uq_user: user_id" }], _queryContract: qc }] });
    const a = (await saveMaterializedView(noSortIdx, Opts())).next;
    await expect(executeMvCommand("publish", a, Opts())).rejects.toMatchObject({ status: 400, reasons: expect.arrayContaining([expect.stringMatching(/sort by 'created_at' is not covered/)]) });
    // добавили индекс на sort-колонку (подтверждённый человеком) → Published
    const covered = { ...a, views: a.views.map((v) => ({ ...v, _indexDefinitions: [...v._indexDefinitions, { name: "IX_created_at", kind: "Sort", columns: ["created_at"] }] })) };
    const b = (await saveMaterializedView(covered, Opts)).next;
    expect((await executeMvCommand("publish", b, Opts())).next._apiStatus).toBe("Published");
    // roundtrip: подтверждённые queryContract/indexDefinitions сохраняются без потерь
    const back = detailToMvState(await getMaterializedView(b._apiId));
    expect(back.views[0]._queryContract).toEqual(qc);
    expect(back.views[0]._indexDefinitions.map((i) => i.name).sort()).toEqual(["IX_created_at", "PK_chat_sessions", "uq_user"]);
  });

  it("Draft без queryContract сохраняется свободно (legacy-дизайны остаются Draft до заполнения человеком — FE-010)", async () => {
    const { next } = await saveMaterializedView(fullMv(), Opts());
    expect(next._apiStatus).toBe("Draft");
    expect(next.views.every((v) => v._queryContract === null)).toBe(true);
  });
});

describe("К5: повторный Save → /draft; no-op сохраняет прежнюю версию", () => {
  it("переименование tableName без подтверждённого ключа — отказ 400: viewKey это идентичность, не меняется молча (§3, замечание AR 74dd1bc0)", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    const renamed = { ...a, views: a.views.map((v, i) => (i === 0 ? { ...v, tableName: "chat_sessions_v2" } : v)) };
    await expect(saveMaterializedView(renamed, Opts())).rejects.toMatchObject({ status: 400, reasons: expect.arrayContaining([expect.stringMatching(/viewKey is identity/)]) });
    expect((await getMaterializedView(a._apiId)).version).toBe(1); // документ не изменён
  });

  it("удаление существующей View из документа — тоже отказ 400 (идентичность не удаляется молча)", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    const removed = { ...a, views: a.views.slice(1) };
    await expect(saveMaterializedView(removed, Opts())).rejects.toMatchObject({ status: 400 });
  });

  it("новая View в существующем документе: tableName не из сохранённых → сервис выводит slug, 200", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    const added = { ...a, views: [...a.views, { ...fullMv().views[1], _id: "v3", tableName: "chat_feedback", _viewKey: undefined }] };
    const b = (await saveMaterializedView(added, Opts())).next;
    expect(b._apiVersion).toBe(2);
    expect((await getMaterializedView(a._apiId)).views.find((v) => v.tableName === "chat_feedback").viewKey).toBe("chat-feedback");
  });

  it("viewKey не меняется после Start при том же tableName (клиент ключ не отправляет)", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    await saveMaterializedView({ ...a, contextName: "Chat2" }, Opts());
    const stored = (await getMaterializedView(a._apiId)).views.find((v) => v.tableName === "chat_sessions");
    expect(stored.viewKey).toBe("chat-sessions");
  });

  it("no-op: Save без изменений → 200 с прежней версией", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    expect((await saveMaterializedView(a, Opts())).response.version).toBe(1);
  });

  it("lifecycle: Publish → Published (полный документ); Save в Published → 400; Deprecate с reason; Revise из Deprecated → 400", async () => {
    let a = (await saveMaterializedView(publishableMv(), Opts())).next;
    a = (await executeMvCommand("publish", a, Opts())).next;
    expect(a._apiStatus).toBe("Published");
    await expect(executeMvCommand("save", a, Opts())).rejects.toMatchObject({ status: 400 });
    a = (await executeMvCommand("deprecate", a, Opts({ reason: "Проекция заменена" }))).next;
    await expect(executeMvCommand("revise", a, Opts())).rejects.toMatchObject({ status: 400 });
  });

  it("Start без единой View → 400", async () => {
    await expect(saveMaterializedView(fullMv({ views: [] }), Opts())).rejects.toMatchObject({ status: 400, reasons: [/at least one ViewDefinition/] });
  });

  it("correlation: exact retry не дублирует; token + другой payload → 409", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    const corr = "55555555-5555-4333-8444-555555555555";
    const r1 = await executeMvCommand("save", { ...a, contextName: "X", _pendingCorrelation: corr }, Opts());
    const r2 = await executeMvCommand("save", { ...a, contextName: "X", _pendingCorrelation: corr }, Opts());
    expect(r2.response.version).toBe(r1.response.version);
    await expect(executeMvCommand("save", { ...a, contextName: "Y", _pendingCorrelation: corr }, Opts())).rejects.toMatchObject({ status: 409 });
  });
});

describe("К6: реестр имеет полный filtered total; OpenAPI детерминирована; Markdown совпадает по смыслу", () => {
  it("total — полное число документов после фильтров; фильтры designId/viewKey/status/q; viewsSummary в карточке", async () => {
    await saveMaterializedView(fullMv(), Opts());
    await saveMaterializedView(fullMv({ contextName: "Billing", views: [{ ...fullMv().views[0], tableName: "invoices" }] }), Opts({ designId: DESIGN2 }));
    expect((await listMaterializedViews({ page: 1, pageSize: 1 })).total).toBe(2);
    expect((await listMaterializedViews({ designId: DESIGN })).total).toBe(1);
    expect((await listMaterializedViews({ viewKey: "chat-messages" })).total).toBe(1);
    expect((await listMaterializedViews({ q: "bil" })).total).toBe(1);
    expect((await listMaterializedViews({ designId: DESIGN, q: "нет" })).total).toBe(0);
    const { items } = await listMaterializedViews({ designId: DESIGN });
    expect(items[0].viewsSummary.map((v) => v.viewKey).sort()).toEqual(["chat-messages", "chat-sessions"]);
    for (const k of ["materializedViewId", "designId", "contextName", "status", "version", "updatedAt"]) expect(items[0][k], k).toBeDefined();
  });

  it("OpenAPI детерминирован: одинаковый документ → одинаковые bytes; схема таблицы из колонок", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    const d = await getMaterializedView(a._apiId);
    const o = materializedViewOpenApi(d);
    expect(JSON.stringify(materializedViewOpenApi(JSON.parse(JSON.stringify(d))))).toBe(JSON.stringify(o));
    expect(Object.keys(o.components.schemas)).toEqual(["chat_messages", "chat_sessions"]);
    expect(o.components.schemas.chat_sessions.properties.id).toEqual({ type: "uuid", "x-source": "ChatSessionCreated.AggregateId", "x-query-dto": "id" });
    expect(o.components.schemas.chat_sessions["x-indexes"]).toEqual(["PK: id", "IX_user_id: user_id"]);
  });

  it("Draft и Published различаются только меткой x-dtf-status", async () => {
    const a = (await saveMaterializedView(publishableMv(), Opts())).next;
    const draft = await getMaterializedView(a._apiId);
    const pub = (await executeMvCommand("publish", a, Opts())).next;
    const published = await getMaterializedView(pub._apiId);
    const strip = (x) => { const { "x-dtf-status": s, info, ...rest } = x; return rest; };
    expect(strip(materializedViewOpenApi(published))).toEqual(strip(materializedViewOpenApi(draft)));
    expect(materializedViewOpenApi(published)["x-dtf-status"]).toBe("Published");
  });

  it("Markdown детерминирован и содержит те же Views/колонки/проекции/индексы, что OpenAPI", async () => {
    const a = (await saveMaterializedView(fullMv(), Opts())).next;
    const d = await getMaterializedView(a._apiId);
    const md = materializedViewMarkdown(d);
    expect(materializedViewMarkdown(JSON.parse(JSON.stringify(d)))).toBe(md);
    expect(md).toContain("## View: chat-sessions (chat_sessions)");
    expect(md).toContain("- id: uuid ← ChatSessionCreated.AggregateId → id");
    expect(md).toContain("- ChatSessionCreated → INSERT");
    expect(md).toContain("- PK: id");
    expect(md).toContain("## View: chat-messages");
  });
});

describe("К7/К8: named tests покрывают список; write недоступен в read-only preview; форма согласована", () => {
  it("writeEnabled=false → отклонено до транспорта", async () => {
    await expect(saveMaterializedView(fullMv(), Opts({ writeEnabled: false }))).rejects.toMatchObject({ status: 0, message: /read-only/ });
  });

  it("404 на чужой id", async () => {
    await expect(getMaterializedView("00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({ status: 404 });
  });

  it("изолированные решения по вердикту AR ecebf749/787cbadd: affected/columns → sourceFields; viewKey — СЕРВИС выводит", () => {
    expect(AFFECTED_MAPPING).toBe("sourceFields");
    expect(PARTIAL_COLUMN_MAPPING).toBe("partialToSource");
    expect(VIEW_KEY_MODE).toBe("serverGenerated");
  });

  it("без подтверждённого ключа клиент viewKey НЕ отправляет — берёт из ответа сервиса (787cbadd)", async () => {
    const mv = fullMv();
    expect(mv.views.every((v) => v._viewKeyConfirmed === undefined)).toBe(true);
    const doc = mvStateToDocument(mv);
    for (const v of doc.views) expect("viewKey" in v).toBe(false); // не генерируем slug на клиенте
    const { next } = await saveMaterializedView(mv, Opts());
    // ключи назначены сервисом (slug из tableName) и вернулись в документе
    const stored = await getMaterializedView(next._apiId);
    expect(stored.views.map((v) => v.viewKey).sort()).toEqual(["chat-messages", "chat-sessions"]);
    expect(next.views.map((v) => v._viewKey).sort()).toEqual(["chat-messages", "chat-sessions"]);
    expect(next.views.map((v) => v._viewKeyOf ?? v._viewKey).sort()).toEqual(["chat-messages", "chat-sessions"]); // для отображения read-only
  });

  it("явно подтверждённый пользователем _viewKey отправляется; невыводимый ключ → 400 сервиса", async () => {
    const mv = fullMv();
    mv.views[0]._viewKey = "sessions-custom";
    mv.views[0]._viewKeyConfirmed = true;
    const { next } = await saveMaterializedView(mv, Opts());
    expect((await getMaterializedView(next._apiId)).views.find((v) => v.tableName === "chat_sessions").viewKey).toBe("sessions-custom");
    // tableName только из символов, не дающих slug → сервис не может вывести ключ
    const bad = fullMv({ views: [{ ...fullMv().views[0], tableName: "***" }] });
    await expect(saveMaterializedView(bad, Opts({ designId: DESIGN2 }))).rejects.toMatchObject({ status: 400, reasons: expect.arrayContaining([expect.stringMatching(/not derivable/)]) });
  });

  it("модуль без localhost/bc-api; форма предлагает enums схемы", () => {
    const src = readFileSync(fileURLToPath(new URL("../lib/mv-api.js", import.meta.url)), "utf8");
    expect(src).not.toMatch(/localhost/);
    const form = readFileSync(fileURLToPath(new URL("../canvases/MaterializedViewsCanvas.jsx", import.meta.url)), "utf8");
    for (const t of VIEW_TYPES) expect(form).toContain(`"${t}"`);
    for (const a of PROJECTION_ACTIONS) expect(form).toContain(`"${a}"`);
  });

  // Живой прогон 2026-12-10 (UI → Gravitee): тип «—» уходил как `type: ""`, сервис отвечал
  // 400 «unknown variant ``, expected one of `Основная`, …» — значение вне enum отправлять нельзя.
  it("не выбранный Тип НЕ отправляется как пустая строка (значение вне enum viewType); выбранный — уходит", () => {
    const blank = viewToDefinition({ ...fullMv().views[0], type: "" });
    expect("type" in blank).toBe(false);
    const chosen = viewToDefinition({ ...fullMv().views[0], type: "Основная" });
    expect(chosen.type).toBe("Основная");
    // негативный контроль: строка «» действительно не входит в enum формы
    expect(VIEW_TYPES).not.toContain("");
  });
});
