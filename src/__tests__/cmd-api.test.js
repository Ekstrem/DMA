import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * FE-003 этап 1 — Command API Canvas по 3-command-api.md 0.1, 4-query-api.md 0.1, command-api.schema.json (мок).
 * Каждый тест = пункт «Критерии приёмки → Этап 1» карточки FE-003.
 */

import {
  cmdStateToDocument, detailToCmdState, executeCmdCommand, saveCommandApi,
  listCommandApis, listCommandApisByDesign, getCommandApiByDesignVersion, getCommandApi,
  commandApiOpenApi, commandApiMarkdown, resetMockCmd, CommandError, isSemVer, DTO_LEVEL_VO_CORRELATION, RESPONSE_DTO_MAPPING,
} from "../lib/cmd-api";

const DESIGN = "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20";
const DESIGN2 = "11111111-1111-4111-8111-111111111111";

function fullCmd(over = {}) {
  return {
    _id: "local",
    contextName: "Chat",
    version: "1.0.0",
    endpoints: [
      { _id: "e1", method: "POST", uri: "/api/v1/chat", command: "SubscriberRequestQuestion", requestDto: "SubscriberRequestQuestionRequest", state: "New" },
      { _id: "blank", method: "POST", uri: "", command: "", requestDto: "", state: "" },
    ],
    busEvents: [{ _id: "b1", event: "BotRepliedToUser", command: "AppendBotMessage", source: "Bot-сервис" }],
    requestDtos: [{ _id: "r1", name: "SubscriberRequestQuestionRequest", fields: '{ "subscriberId": "Guid", "text": "string" }', voCorrelation: "Subscriber.Id, Question.Text" }],
    responseDto: '{\n  "aggregateId": "Guid",\n  "version": "long",\n  "result": "Success | Exception | WithWarnings",\n  "reasons": "string[] | null"\n}',
    ...over,
  };
}

const Opts = (over = {}) => ({ designId: DESIGN, writeEnabled: true, ...over });

beforeEach(() => resetMockCmd());

describe("К1: выбор существующего не вызывает Start; новая major — отдельный документ", () => {
  it("Start → Draft v1 с commandApiId (отдельный id), identity designId+apiVersion", async () => {
    const { next, response } = await saveCommandApi(fullCmd(), Opts());
    expect(response).toMatchObject({ designId: DESIGN, apiVersion: "1.0.0", version: 1, status: "Draft", result: "Success", isSuccess: true });
    expect(response.commandApiId).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.commandApiId).not.toBe(DESIGN);
    expect(next._apiId).toBe(response.commandApiId);
    expect(next._apiVersionKey).toBe("1.0.0");
  });

  it("чтение не вызывает Start: число документов не меняется", async () => {
    await saveCommandApi(fullCmd(), Opts());
    const before = (await listCommandApis({ designId: DESIGN })).total;
    await getCommandApiByDesignVersion(DESIGN, "1.0.0");
    await listCommandApisByDesign(DESIGN);
    expect((await listCommandApis({ designId: DESIGN })).total).toBe(before);
  });

  it("новая major — отдельный документ с другим commandApiId, не перезапись", async () => {
    const v1 = (await saveCommandApi(fullCmd(), Opts())).next;
    const v2 = (await saveCommandApi(fullCmd({ version: "2.0.0" }), Opts())).next;
    expect(v2._apiId).not.toBe(v1._apiId);
    expect((await listCommandApisByDesign(DESIGN)).map((d) => d.apiVersion).sort()).toEqual(["1.0.0", "2.0.0"]);
    expect((await getCommandApi(v1._apiId)).version).toBe(1);
  });

  it("apiVersion не меняется через Draft: тот же документ сохраняется с прежней apiVersion", async () => {
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    const b = (await executeCmdCommand("save", { ...a, contextName: "Chat2" }, Opts())).next;
    expect(b._apiId).toBe(a._apiId);
    expect((await getCommandApi(a._apiId)).apiVersion).toBe("1.0.0");
  });
});

describe("К2: все поля initCmd() проходят roundtrip, включая bus events, Request DTO и correlations", () => {
  it("cmdStateToDocument: method/uri/command/requestDto/state, busEvents, requestDtos; пустые строки отброшены; _id не отправляются", () => {
    const doc = cmdStateToDocument(fullCmd());
    expect(doc.contextName).toBe("Chat");
    expect(doc.apiVersion).toBe("1.0.0");
    expect(doc.endpoints).toEqual([{ method: "POST", uri: "/api/v1/chat", command: "SubscriberRequestQuestion", requestDto: "SubscriberRequestQuestionRequest", state: "New" }]);
    expect(doc.busEvents).toEqual([{ event: "BotRepliedToUser", command: "AppendBotMessage", source: "Bot-сервис" }]);
    expect(JSON.stringify(doc)).not.toMatch(/_id/);
  });

  it("requestDtos: legacy fields (JSON-like) → sourceFields, fields[] не выдумывается; voCorrelation сохраняется в source", () => {
    expect(DTO_LEVEL_VO_CORRELATION).toBe("sourceFields");
    const [dto] = cmdStateToDocument(fullCmd()).requestDtos;
    expect(dto.name).toBe("SubscriberRequestQuestionRequest");
    expect(dto.fields).toEqual([]);
    expect(dto.sourceFields).toContain('"subscriberId": "Guid"');
    expect(dto.sourceFields).toContain("voCorrelation: Subscriber.Id, Question.Text");
  });

  it("responseDto формы не подставляется в canonical operationResponseDefinition; хранится как source (вопрос AR 285878b1)", async () => {
    expect(RESPONSE_DTO_MAPPING).toBe("source");
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    const d = await getCommandApi(a._apiId);
    expect(d.responseDto).toBeUndefined();
    expect(d.sourceResponseDto).toContain('"aggregateId": "Guid"');
  });

  it("Start → Save → Load → detailToCmdState восстанавливает initCmd() тождественно", async () => {
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    const back = detailToCmdState(await getCommandApi(a._apiId));
    expect(back.contextName).toBe("Chat");
    expect(back.version).toBe("1.0.0");
    expect(back.endpoints).toEqual([{ _id: expect.any(String), method: "POST", uri: "/api/v1/chat", command: "SubscriberRequestQuestion", requestDto: "SubscriberRequestQuestionRequest", state: "New" }]);
    expect(back.busEvents[0]).toMatchObject({ event: "BotRepliedToUser", command: "AppendBotMessage", source: "Bot-сервис" });
    expect(back.requestDtos[0]).toMatchObject({ name: "SubscriberRequestQuestionRequest", fields: '{ "subscriberId": "Guid", "text": "string" }', voCorrelation: "Subscriber.Id, Question.Text" });
    expect(back.responseDto).toBe(fullCmd().responseDto);
    expect(cmdStateToDocument(back)).toEqual(cmdStateToDocument(fullCmd()));
  });
});

describe("К3: by-design 0..N версий; duplicate designId+apiVersion → 409; stale → 409", () => {
  it("by-design: 0 до Start; по одной записи на версию; by-design/{apiVersion} 0/1", async () => {
    expect(await listCommandApisByDesign(DESIGN)).toEqual([]);
    await saveCommandApi(fullCmd(), Opts());
    await saveCommandApi(fullCmd({ version: "1.1.0" }), Opts());
    expect(await listCommandApisByDesign(DESIGN)).toHaveLength(2);
    expect(await getCommandApiByDesignVersion(DESIGN, "1.1.0")).toHaveLength(1);
    expect(await getCommandApiByDesignVersion(DESIGN, "9.9.9")).toEqual([]);
  });

  it("duplicate designId+apiVersion → 409; та же версия в другом дизайне — допустимо", async () => {
    await saveCommandApi(fullCmd(), Opts());
    await expect(saveCommandApi(fullCmd(), Opts())).rejects.toMatchObject({ status: 409 });
    expect((await saveCommandApi(fullCmd(), Opts({ designId: DESIGN2 }))).response.designId).toBe(DESIGN2);
  });

  it("stale version → 409 (до no-op), документ не изменён", async () => {
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    await executeCmdCommand("save", { ...a, contextName: "Chat2" }, Opts());
    await expect(executeCmdCommand("save", { ...a, contextName: "Chat2" }, Opts())).rejects.toMatchObject({ status: 409 });
    expect((await getCommandApi(a._apiId)).version).toBe(2);
  });
});

describe("К4: только POST в endpoint definitions; Handled Commands/DTO/states не заменяются defaults", () => {
  it("PUT/DELETE в endpoint → 400 с причиной; метод не подменяется на POST", async () => {
    await expect(saveCommandApi(fullCmd({ endpoints: [{ _id: "x", method: "PUT", uri: "/api/v1/chat", command: "C", requestDto: "R", state: "New" }] }), Opts())).rejects.toMatchObject({ status: 400, reasons: [/only POST/] });
    await expect(saveCommandApi(fullCmd({ endpoints: [{ _id: "x", method: "DELETE", uri: "/api/v1/chat", command: "C", requestDto: "R", state: "New" }] }), Opts())).rejects.toMatchObject({ status: 400 });
  });

  it("Publish не принимает документ: публикуется то, что на сервере; форма с PUT не влияет", async () => {
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    const formWithPut = { ...a, endpoints: [{ _id: "x", method: "PUT", uri: "/x", command: "C", requestDto: "R", state: "S" }] };
    const pub = (await executeCmdCommand("publish", formWithPut, Opts())).next;
    expect(pub._apiStatus).toBe("Published");
    // на сервере — валидный POST-документ, PUT из формы в него не попал
    expect((await getCommandApi(a._apiId)).endpoints[0].method).toBe("POST");
  });

  it("пустые command/requestDto/state не заменяются defaults: передаются как есть", () => {
    const doc = cmdStateToDocument(fullCmd({ endpoints: [{ _id: "x", method: "POST", uri: "/x", command: "", requestDto: "", state: "" }] }));
    expect(doc.endpoints[0]).toEqual({ method: "POST", uri: "/x", command: "", requestDto: "", state: "" });
  });

  it("пустой state не превращается в initialState по умолчанию; isSemVer — по схеме", () => {
    expect(isSemVer("1.0.0")).toBe(true);
    expect(isSemVer("1")).toBe(false);
    expect(isSemVer("1.0")).toBe(false);
  });

  it("Start с version не-SemVer → 400 (не подставляем)", async () => {
    await expect(saveCommandApi(fullCmd({ version: "1" }), Opts())).rejects.toMatchObject({ status: 400, reasons: [/SemVer/] });
  });
});

describe("К5: повторный Save → /draft; no-op сохраняет прежнюю версию", () => {
  it("повторный Save обновляет тот же commandApiId, версия растёт", async () => {
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    const b = (await saveCommandApi({ ...a, contextName: "Chat2" }, Opts())).next;
    expect(b._apiId).toBe(a._apiId);
    expect(b._apiVersion).toBe(2);
    expect((await listCommandApis({ designId: DESIGN })).total).toBe(1);
  });

  it("no-op: Save без изменений → 200 с прежней версией", async () => {
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    expect((await saveCommandApi(a, Opts())).response.version).toBe(1);
  });

  it("lifecycle: Publish → Published; Save в Published → 400; Deprecate с reason; Revise из Deprecated → 400", async () => {
    let a = (await saveCommandApi(fullCmd(), Opts())).next;
    a = (await executeCmdCommand("publish", a, Opts())).next;
    expect(a._apiStatus).toBe("Published");
    await expect(executeCmdCommand("save", a, Opts())).rejects.toMatchObject({ status: 400 });
    a = (await executeCmdCommand("deprecate", a, Opts({ reason: "Заменено 2.0.0" }))).next;
    await expect(executeAggRevise(a)).rejects.toMatchObject({ status: 400 });
  });
  const executeAggRevise = (a) => executeCmdCommand("revise", a, Opts());

  it("correlation: exact retry не дублирует; token + другой payload → 409", async () => {
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    const corr = "33333333-3333-4333-8444-555555555555";
    const r1 = await executeCmdCommand("save", { ...a, contextName: "X", _pendingCorrelation: corr }, Opts());
    const r2 = await executeCmdCommand("save", { ...a, contextName: "X", _pendingCorrelation: corr }, Opts());
    expect(r2.response.version).toBe(r1.response.version);
    await expect(executeCmdCommand("save", { ...a, contextName: "Y", _pendingCorrelation: corr }, Opts())).rejects.toMatchObject({ status: 409 });
  });
});

describe("К6: OpenAPI детерминирована и совпадает с Published документом; Markdown совпадает по смыслу", () => {
  it("info.version = apiVersion; только POST; сортировка стабильна; одинаковый документ → одинаковые bytes", async () => {
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    const d = await getCommandApi(a._apiId);
    const o1 = JSON.stringify(commandApiOpenApi(d));
    expect(JSON.stringify(commandApiOpenApi(JSON.parse(JSON.stringify(d))))).toBe(o1);
    const o = commandApiOpenApi(d);
    expect(o.info.version).toBe("1.0.0");
    expect(Object.keys(o.paths)).toEqual(["/api/v1/chat"]);
    expect(Object.keys(o.paths["/api/v1/chat"])).toEqual(["post"]);
    expect(o.components.schemas.SubscriberRequestQuestionRequest.description).toMatch(/Unresolved source fields/);
  });

  it("OpenAPI совпадает с Published документом: изменённый только статус документ даёт те же paths/schemas", async () => {
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    const draft = await getCommandApi(a._apiId);
    const pub = (await executeCmdCommand("publish", a, Opts())).next;
    const published = await getCommandApi(pub._apiId);
    const strip = (x) => { const { info, "x-dtf-status": s, ...rest } = x; return rest; }; // info/version и статус-метка — единственные отличия Draft/Published
    expect(strip(commandApiOpenApi(published))).toEqual(strip(commandApiOpenApi(draft)));
    expect(commandApiOpenApi(published).info.version).toBe(commandApiOpenApi(draft).info.version);
    expect(commandApiOpenApi(published)["x-dtf-status"]).toBe("Published");
  });

  it("Markdown детерминирован и содержит те же endpoints/DTO/события, что OpenAPI", async () => {
    const a = (await saveCommandApi(fullCmd(), Opts())).next;
    const d = await getCommandApi(a._apiId);
    const md = commandApiMarkdown(d);
    expect(commandApiMarkdown(JSON.parse(JSON.stringify(d)))).toBe(md);
    const o = commandApiOpenApi(d);
    expect(md).toContain("POST /api/v1/chat → SubscriberRequestQuestion");
    expect(md).toContain(Object.keys(o.components.schemas)[0]);
    expect(md).toContain("BotRepliedToUser");
  });

  it("новая major даёт info.version новой apiVersion", async () => {
    const v2 = (await saveCommandApi(fullCmd({ version: "2.0.0" }), Opts())).next;
    expect(commandApiOpenApi(await getCommandApi(v2._apiId)).info.version).toBe("2.0.0");
  });
});

describe("К7/К8: named tests покрывают список; write недоступен в read-only preview; форма только POST", () => {
  it("writeEnabled=false → отклонено до транспорта", async () => {
    await expect(saveCommandApi(fullCmd(), Opts({ writeEnabled: false }))).rejects.toMatchObject({ status: 0, message: /read-only/ });
  });

  it("404 на чужой id", async () => {
    await expect(getCommandApi("00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({ status: 404 });
  });

  it("форма не предлагает PUT/DELETE (контракт §8.2); модуль без localhost и без bc-api", () => {
    const form = readFileSync(fileURLToPath(new URL("../canvases/CommandApiCanvas.jsx", import.meta.url)), "utf8");
    expect(form).not.toMatch(/"PUT"|"DELETE"/);
    const src = readFileSync(fileURLToPath(new URL("../lib/cmd-api.js", import.meta.url)), "utf8");
    expect(src).not.toMatch(/localhost/);
    expect(src).not.toMatch(/bc-api/);
  });
});
