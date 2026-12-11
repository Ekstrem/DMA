import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * FE-004 этап 1 — Query API Canvas по 3-command-api.md 0.1, 4-query-api.md 0.1, query-api.schema.json (мок).
 * Каждый тест = пункт «Критерии приёмки → Этап 1» карточки FE-004.
 */

import {
  queryStateToDocument, detailToQueryState, executeQueryCommand, saveQueryApi,
  listQueryApis, listQueryApisByDesign, getQueryApiByDesignVersion, getQueryApi,
  queryApiOpenApi, queryApiMarkdown, resetMockQuery, CONSUMER_ENDPOINTS_MAPPING,
} from "../lib/query-api";

const DESIGN = "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20";
const DESIGN2 = "11111111-1111-4111-8111-111111111111";

function fullQuery(over = {}) {
  return {
    _id: "local",
    contextName: "Chat",
    version: "1.0.0",
    endpoints: [
      { _id: "e1", method: "GET", uri: "/api/v1/chat/{id}", description: "Детали сессии", responseDto: "ChatDetailResponse", mvSource: "chat_sessions" },
      { _id: "e2", method: "GET", uri: "/api/v1/chat", description: "Список сессий", responseDto: "ChatListResponse", mvSource: "chat_sessions" },
      { _id: "blank", method: "GET", uri: "", description: "", responseDto: "", mvSource: "" },
    ],
    responseDtos: [
      { _id: "r1", name: "ChatDetailResponse", fields: '"id": Guid ← MV: chat_sessions.id, "status": string ← MV: chat_sessions.status' },
      { _id: "r2", name: "ChatListResponse", fields: '"items": ChatDetailResponse[] ← MV: chat_sessions' },
    ],
    consumers: [{ _id: "c1", consumer: "UI оператора", endpoints: "GET /api/v1/chat/{id}, GET /api/v1/chat", purpose: "Показать очередь и детали" }],
    ...over,
  };
}

const Opts = (over = {}) => ({ designId: DESIGN, writeEnabled: true, ...over });

beforeEach(() => resetMockQuery());

describe("К1: выбор существующего не вызывает Start; новая major — отдельный документ", () => {
  it("Start → Draft v1 с queryApiId (отдельный id), identity designId+apiVersion", async () => {
    const { next, response } = await saveQueryApi(fullQuery(), Opts());
    expect(response).toMatchObject({ designId: DESIGN, apiVersion: "1.0.0", version: 1, status: "Draft", result: "Success", isSuccess: true });
    expect(response.queryApiId).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.queryApiId).not.toBe(DESIGN);
    expect(next._apiId).toBe(response.queryApiId);
    expect(next._apiVersionKey).toBe("1.0.0");
  });

  it("чтение не вызывает Start: число документов не меняется", async () => {
    await saveQueryApi(fullQuery(), Opts());
    const before = (await listQueryApis({ designId: DESIGN })).total;
    await getQueryApiByDesignVersion(DESIGN, "1.0.0");
    await listQueryApisByDesign(DESIGN);
    expect((await listQueryApis({ designId: DESIGN })).total).toBe(before);
  });

  it("новая major — отдельный документ, не перезапись", async () => {
    const v1 = (await saveQueryApi(fullQuery(), Opts())).next;
    const v2 = (await saveQueryApi(fullQuery({ version: "2.0.0" }), Opts())).next;
    expect(v2._apiId).not.toBe(v1._apiId);
    expect((await listQueryApisByDesign(DESIGN)).map((d) => d.apiVersion).sort()).toEqual(["1.0.0", "2.0.0"]);
    expect((await getQueryApi(v1._apiId)).version).toBe(1);
  });
});

describe("К2: все поля initQuery() проходят roundtrip, включая Consumers, DTO и MV annotations", () => {
  it("queryStateToDocument: endpoints (method/uri/description/responseDto/mvSource), пустые строки отброшены", () => {
    const doc = queryStateToDocument(fullQuery());
    expect(doc.endpoints).toEqual([
      { method: "GET", uri: "/api/v1/chat/{id}", description: "Детали сессии", responseDto: "ChatDetailResponse", mvSource: "chat_sessions" },
      { method: "GET", uri: "/api/v1/chat", description: "Список сессий", responseDto: "ChatListResponse", mvSource: "chat_sessions" },
    ]);
    expect(JSON.stringify(doc)).not.toMatch(/_id/);
  });

  // ФАКТ по канону+DTO (2026-12-10, живой прогон): canonical место legacy-текста — ПОЛЕ ДОКУМЕНТА sourceFields
  // (объект, additionalProperties: true). На уровне Response DTO такого поля в каноне НЕТ (additionalProperties: false),
  // а consumerDefinition.sourceFields в каноне описано строкой, тогда как DTO ждёт map — противоречие канон↔DTO.
  // Поэтому клиент не отправляет per-DTO/per-consumer sourceFields: текст уходит в документный объект.
  it("responseDtos: аннотированные fields → документный sourceFields, fields[] не выдумывается (паттерн 305da9ea)", () => {
    const doc = queryStateToDocument(fullQuery());
    const [d1] = doc.responseDtos;
    expect(d1.name).toBe("ChatDetailResponse");
    expect(d1.fields).toEqual([]);
    expect("sourceFields" in d1).toBe(false); // канон: additionalProperties: false на responseDtoDefinition
    expect(doc.sourceFields["responseDto:ChatDetailResponse"]).toContain("← MV: chat_sessions.id");
  });

  it("consumers: endpoints свободным текстом → sourceFields СТРОКОЙ у потребителя (канон = DTO после 0fff904); endpoints: []; сплит по запятой запрещён", () => {
    expect(CONSUMER_ENDPOINTS_MAPPING).toBe("sourceFields");
    const doc = queryStateToDocument(fullQuery());
    const [c] = doc.consumers;
    expect(c.consumer).toBe("UI оператора");
    expect(c.endpoints).toEqual([]); // required по схеме, пустой до подтверждения
    // норма @AR 67f73675: «свободный текст формы — строка в source*»; DTO — Option<String> с 0fff904
    expect(c.sourceFields).toBe("GET /api/v1/chat/{id}, GET /api/v1/chat");
    expect("consumer:UI оператора.endpoints" in (doc.sourceFields ?? {})).toBe(false); // в документный map больше не кладём
    expect(c.purpose).toBe("Показать очередь и детали");
  });

  it("после подтверждения: consumers.endpoints[] разрешённые + sourceFields отсутствует — roundtrip сохраняет массив", async () => {
    const resolved = { contextName: "Chat", apiVersion: "1.0.0", endpoints: [], responseDtos: [], consumers: [{ consumer: "UI", endpoints: ["GET /a", "GET /b"], purpose: "p" }] };
    resetMockQuery([{ ...resolved, queryApiId: "99999999-9999-4999-8999-999999999999", designId: DESIGN, version: 3, status: "Draft" }]);
    const back = detailToQueryState(await getQueryApi("99999999-9999-4999-8999-999999999999"));
    expect(back.consumers[0].endpoints).toBe("GET /a, GET /b");
  });

  it("Start → Save → Load → detailToQueryState восстанавливает initQuery() тождественно", async () => {
    const a = (await saveQueryApi(fullQuery(), Opts())).next;
    const back = detailToQueryState(await getQueryApi(a._apiId));
    expect(back.contextName).toBe("Chat");
    expect(back.version).toBe("1.0.0");
    expect(back.endpoints.map((e) => e.uri)).toEqual(["/api/v1/chat/{id}", "/api/v1/chat"]);
    expect(back.endpoints[0]).toMatchObject({ method: "GET", description: "Детали сессии", responseDto: "ChatDetailResponse", mvSource: "chat_sessions" });
    expect(back.responseDtos[0]).toMatchObject({ name: "ChatDetailResponse", fields: fullQuery().responseDtos[0].fields });
    expect(back.consumers[0]).toMatchObject({ consumer: "UI оператора", endpoints: "GET /api/v1/chat/{id}, GET /api/v1/chat", purpose: "Показать очередь и детали" });
    expect(queryStateToDocument(back)).toEqual(queryStateToDocument(fullQuery()));
  });
});

describe("К3: by-design 0..N версий; duplicate designId+apiVersion → 409; stale → 409", () => {
  it("by-design: 0 до Start; по записи на версию; by-design/{apiVersion} 0/1", async () => {
    expect(await listQueryApisByDesign(DESIGN)).toEqual([]);
    await saveQueryApi(fullQuery(), Opts());
    await saveQueryApi(fullQuery({ version: "1.1.0" }), Opts());
    expect(await listQueryApisByDesign(DESIGN)).toHaveLength(2);
    expect(await getQueryApiByDesignVersion(DESIGN, "1.1.0")).toHaveLength(1);
    expect(await getQueryApiByDesignVersion(DESIGN, "9.9.9")).toEqual([]);
  });

  it("duplicate designId+apiVersion → 409; та же версия в другом дизайне — допустимо", async () => {
    await saveQueryApi(fullQuery(), Opts());
    await expect(saveQueryApi(fullQuery(), Opts())).rejects.toMatchObject({ status: 409 });
    expect((await saveQueryApi(fullQuery(), Opts({ designId: DESIGN2 }))).response.designId).toBe(DESIGN2);
  });

  it("stale version → 409 (до no-op), документ не изменён", async () => {
    const a = (await saveQueryApi(fullQuery(), Opts())).next;
    await executeQueryCommand("save", { ...a, contextName: "Chat2" }, Opts());
    await expect(executeQueryCommand("save", { ...a, contextName: "Chat2" }, Opts())).rejects.toMatchObject({ status: 409 });
    expect((await getQueryApi(a._apiId)).version).toBe(2);
  });
});

describe("К4: только GET в Query Endpoint definitions; MV Sources/fields не заменяются defaults", () => {
  it("POST/PUT/DELETE в endpoint → 400; метод не подменяется на GET", async () => {
    for (const m of ["POST", "PUT", "DELETE"]) {
      await expect(saveQueryApi(fullQuery({ endpoints: [{ _id: "x", method: m, uri: "/x", description: "d", responseDto: "R", mvSource: "mv" }] }), Opts())).rejects.toMatchObject({ status: 400, reasons: [/only GET/] });
    }
  });

  it("пустой mvSource/responseDto передаются как есть, без подстановки", () => {
    const doc = queryStateToDocument(fullQuery({ endpoints: [{ _id: "x", method: "GET", uri: "/x", description: "", responseDto: "", mvSource: "" }] }));
    expect(doc.endpoints[0]).toEqual({ method: "GET", uri: "/x", description: "", responseDto: "", mvSource: "" });
  });

  it("Start с version не-SemVer → 400", async () => {
    await expect(saveQueryApi(fullQuery({ version: "1" }), Opts())).rejects.toMatchObject({ status: 400, reasons: [/SemVer/] });
  });
});

describe("К5: повторный Save → /draft; no-op сохраняет прежнюю версию", () => {
  it("повторный Save обновляет тот же queryApiId, версия растёт; apiVersion не меняется", async () => {
    const a = (await saveQueryApi(fullQuery(), Opts())).next;
    const b = (await saveQueryApi({ ...a, contextName: "Chat2" }, Opts())).next;
    expect(b._apiId).toBe(a._apiId);
    expect(b._apiVersion).toBe(2);
    expect((await getQueryApi(a._apiId)).apiVersion).toBe("1.0.0");
  });

  it("no-op: Save без изменений → 200 с прежней версией", async () => {
    const a = (await saveQueryApi(fullQuery(), Opts())).next;
    expect((await saveQueryApi(a, Opts())).response.version).toBe(1);
  });

  it("lifecycle: Publish → Published; Save в Published → 400; Deprecate; Revise из Deprecated → 400", async () => {
    let a = (await saveQueryApi(fullQuery(), Opts())).next;
    a = (await executeQueryCommand("publish", a, Opts())).next;
    expect(a._apiStatus).toBe("Published");
    await expect(executeQueryCommand("save", a, Opts())).rejects.toMatchObject({ status: 400 });
    a = (await executeQueryCommand("deprecate", a, Opts({ reason: "Заменено 2.0.0" }))).next;
    await expect(executeQueryCommand("revise", a, Opts())).rejects.toMatchObject({ status: 400 });
  });

  it("correlation: exact retry не дублирует; token + другой payload → 409", async () => {
    const a = (await saveQueryApi(fullQuery(), Opts())).next;
    const corr = "44444444-4444-4333-8444-555555555555";
    const r1 = await executeQueryCommand("save", { ...a, contextName: "X", _pendingCorrelation: corr }, Opts());
    const r2 = await executeQueryCommand("save", { ...a, contextName: "X", _pendingCorrelation: corr }, Opts());
    expect(r2.response.version).toBe(r1.response.version);
    await expect(executeQueryCommand("save", { ...a, contextName: "Y", _pendingCorrelation: corr }, Opts())).rejects.toMatchObject({ status: 409 });
  });
});

describe("К6: список имеет полный filtered total; пустой список ≠ 404", () => {
  it("total — полное число после фильтров, не размер страницы", async () => {
    await saveQueryApi(fullQuery(), Opts());
    await saveQueryApi(fullQuery({ version: "1.1.0" }), Opts());
    await saveQueryApi(fullQuery({ version: "1.2.0" }), Opts());
    await saveQueryApi(fullQuery({ contextName: "Billing" }), Opts({ designId: DESIGN2 }));
    const page = await listQueryApis({ designId: DESIGN, page: 1, pageSize: 2 });
    expect(page.items.length).toBe(2);
    expect(page.total).toBe(3);
    expect((await listQueryApis({ designId: DESIGN, apiVersion: "1.1.0" })).total).toBe(1);
    expect((await listQueryApis({ q: "bil" })).total).toBe(1);
  });

  it("пустой список → 200 с total 0 и items [], не 404; 404 — только по id документа", async () => {
    const r = await listQueryApis({ designId: DESIGN, q: "нет-такого" });
    expect(r.total).toBe(0);
    expect(r.items).toEqual([]);
    await expect(getQueryApi("00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({ status: 404 });
  });

  it("карточка реестра = queryApiId+designId+contextName+apiVersion+status+version+updatedAt (§2)", async () => {
    await saveQueryApi(fullQuery(), Opts());
    const { items } = await listQueryApis({ designId: DESIGN });
    for (const k of ["queryApiId", "designId", "contextName", "apiVersion", "status", "version", "updatedAt"]) expect(items[0][k], k).toBeDefined();
  });
});

describe("К7: OpenAPI детерминирована и совпадает с Published документом; Markdown совпадает по смыслу", () => {
  it("info.version = apiVersion; только GET; сортировка стабильна; одинаковый документ → одинаковые bytes", async () => {
    const a = (await saveQueryApi(fullQuery(), Opts())).next;
    const d = await getQueryApi(a._apiId);
    const o = queryApiOpenApi(d);
    expect(JSON.stringify(queryApiOpenApi(JSON.parse(JSON.stringify(d))))).toBe(JSON.stringify(o));
    expect(o.info.version).toBe("1.0.0");
    expect(Object.keys(o.paths)).toEqual(["/api/v1/chat", "/api/v1/chat/{id}"]);
    for (const p of Object.values(o.paths)) expect(Object.keys(p)).toEqual(["get"]);
    // x-mv-source — расширение уровня операции (get), не path: Gravitee читает его из операции
    expect(o.paths["/api/v1/chat/{id}"].get["x-mv-source"]).toBe("chat_sessions");
    expect(o.paths["/api/v1/chat/{id}"]["x-mv-source"]).toBeUndefined();
  });

  it("Draft и Published различаются только меткой x-dtf-status", async () => {
    const a = (await saveQueryApi(fullQuery(), Opts())).next;
    const draft = await getQueryApi(a._apiId);
    const pub = (await executeQueryCommand("publish", a, Opts())).next;
    const published = await getQueryApi(pub._apiId);
    const strip = (x) => { const { "x-dtf-status": s, ...rest } = x; return rest; };
    expect(strip(queryApiOpenApi(published))).toEqual(strip(queryApiOpenApi(draft)));
    expect(queryApiOpenApi(published)["x-dtf-status"]).toBe("Published");
  });

  it("Markdown детерминирован и содержит те же endpoints/DTO/consumers", async () => {
    const a = (await saveQueryApi(fullQuery(), Opts())).next;
    const d = await getQueryApi(a._apiId);
    const md = queryApiMarkdown(d);
    expect(queryApiMarkdown(JSON.parse(JSON.stringify(d)))).toBe(md);
    expect(md).toContain("GET /api/v1/chat/{id} → ChatDetailResponse ← MV: chat_sessions");
    expect(md).toContain("ChatListResponse");
    expect(md).toContain("UI оператора");
  });
});

describe("К8/К9: named tests покрывают список; write недоступен в read-only preview", () => {
  it("writeEnabled=false → отклонено до транспорта", async () => {
    await expect(saveQueryApi(fullQuery(), Opts({ writeEnabled: false }))).rejects.toMatchObject({ status: 0, message: /read-only/ });
  });

  it("модуль без localhost и без bc-api; форма предлагает только GET", () => {
    const src = readFileSync(fileURLToPath(new URL("../lib/query-api.js", import.meta.url)), "utf8");
    expect(src).not.toMatch(/localhost/);
    const form = readFileSync(fileURLToPath(new URL("../canvases/QueryApiCanvas.jsx", import.meta.url)), "utf8");
    expect(form).toMatch(/options: \["GET"\]/);
    expect(form).not.toMatch(/"POST"|"PUT"|"DELETE"/);
  });
});
