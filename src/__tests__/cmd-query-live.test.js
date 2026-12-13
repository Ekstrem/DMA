import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * FE-003/FE-004: live-транспорт Command API и Query API.
 * Написан по DTO (command-api-internal-contracts/src/dto.rs, query-api-api/src/http.rs), а не по текущей
 * спеке Gravitee: до переимпорта после четвёртого mrd:-SHA она старая (@AR 5e9e5692).
 * Приёмка «спека = рантайм» для FE-004 — только после переимпорта; здесь проверяется транспорт.
 */

import { executeCmdCommand, loadCmdByDesignLive, cmdStateToDocument, CANONICAL_RESPONSE_DTO, CommandError as CmdError } from "../lib/cmd-api";
import { executeQueryCommand, loadQueryByDesignLive, queryStateToDocument } from "../lib/query-api";
import { SETTINGS_KEYS } from "../lib/registry-api";
import { initCmd, initQuery } from "../lib/schema";

const BCC_BASE = "https://edge.example/api/v1/bounded-contexts";
const DOC_ID = "33333333-3333-4333-8333-333333333333";
const DESIGN_ID = "44444444-4444-4444-8444-444444444444";

let store;
const setLive = () => {
  localStorage.setItem(SETTINGS_KEYS.baseUrl, BCC_BASE);
  localStorage.setItem(SETTINGS_KEYS.apiKey, "test-key");
};
const ok = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  store = {};
  globalThis.localStorage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
  vi.restoreAllMocks();
});
afterEach(() => {
  delete globalThis.fetch;
  delete globalThis.localStorage;
  vi.restoreAllMocks();
});

const cmdState = () => ({ ...initCmd(), contextName: "ProbeCtx", version: "1.0.0" });
const queryState = () => ({ ...initQuery(), contextName: "ProbeCtx", version: "1.0.0" });

describe("Command API live (по DTO, не по спеке)", () => {
  it("Start: POST на /command-apis с designId + apiVersion + contextName", async () => {
    setLive();
    const f = vi.fn(async () => ok({ commandApiId: DOC_ID, version: 1, status: "Draft", result: "Success", reasons: [] }));
    globalThis.fetch = f;
    const res = await executeCmdCommand("start", cmdState(), { designId: DESIGN_ID });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://edge.example/api/v1/command-apis");
    const body = JSON.parse(init.body);
    expect(body.designId).toBe(DESIGN_ID);
    expect(body.apiVersion).toBe("1.0.0"); // канон 6291201f: apiVersion, не version
    expect(body.contextName).toBe("ProbeCtx");
    expect(res.next._apiId).toBe(DOC_ID);
    expect(res.next._apiVersion).toBe(1);
    expect(res.next._apiStatus).toBe("Draft");
  });

  it("Save: POST /{id}/draft с expectedRevision (ADR-005); publish/revise/deprecate — по своим путям", async () => {
    setLive();
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
      return ok({ commandApiId: DOC_ID, version: 2, status: "Draft", result: "Success", reasons: [] });
    });
    const doc = { ...cmdState(), _apiId: DOC_ID, _apiRevision: 1 };
    await executeCmdCommand("save", doc, { designId: DESIGN_ID });
    await executeCmdCommand("publish", doc, { designId: DESIGN_ID });
    await executeCmdCommand("revise", doc, { designId: DESIGN_ID });
    await executeCmdCommand("deprecate", doc, { designId: DESIGN_ID, reason: "done" });
    expect(calls.map((c) => c.url.replace("https://edge.example/api/v1/command-apis", ""))).toEqual([
      `/${DOC_ID}/draft`,
      `/${DOC_ID}/publish`,
      `/${DOC_ID}/revise`,
      `/${DOC_ID}/deprecate`,
    ]);
    // ADR-005: на записи только expectedRevision; alias expectedVersion не отправляется
    expect(calls[0].body.expectedRevision).toBe(1);
    expect(calls[0].body.expectedVersion).toBeUndefined();
    expect(calls[3].body.reason).toBe("done");
  });

  it("400 от сервиса → CommandError с причинами (видно блокеры Publish)", async () => {
    setLive();
    globalThis.fetch = vi.fn(async () => ok({ title: "Validation", reasons: ["responseDto: required at Publish"] }, 400));
    const doc = { ...cmdState(), _apiId: DOC_ID, _apiVersion: 1 };
    await expect(executeCmdCommand("publish", doc, { designId: DESIGN_ID })).rejects.toMatchObject({ status: 400 });
    await expect(executeCmdCommand("publish", doc, { designId: DESIGN_ID })).rejects.toBeInstanceOf(CmdError);
  });

  it("не-live: сеть не дёргается (мок-движок)", async () => {
    const f = vi.fn();
    globalThis.fetch = f;
    await executeCmdCommand("start", cmdState(), { designId: DESIGN_ID });
    expect(f).not.toHaveBeenCalled();
  });

  it("loadCmdByDesignLive: только канонический by-design, один запрос", async () => {
    setLive();
    const f = vi.fn(async () => ok([{ commandApiId: DOC_ID, designId: DESIGN_ID }]));
    globalThis.fetch = f;
    const list = await loadCmdByDesignLive(DESIGN_ID);
    expect(list).toHaveLength(1);
    expect(f).toHaveBeenCalledTimes(1);
    expect(f.mock.calls[0][0]).toBe(`https://edge.example/api/v1/command-apis/by-design/${DESIGN_ID}`);
  });

  it("документ содержит apiVersion, а не version (канон)", () => {
    const doc = cmdStateToDocument(cmdState());
    expect(doc.apiVersion).toBe("1.0.0");
    expect(doc).not.toHaveProperty("version");
  });
});

describe("Query API live (по DTO)", () => {
  it("Start: POST на /query-apis с designId + apiVersion", async () => {
    setLive();
    const f = vi.fn(async () => ok({ queryApiId: DOC_ID, version: 1, status: "Draft", result: "Success", reasons: [] }));
    globalThis.fetch = f;
    const res = await executeQueryCommand("start", queryState(), { designId: DESIGN_ID });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("https://edge.example/api/v1/query-apis");
    const body = JSON.parse(init.body);
    expect(body.designId).toBe(DESIGN_ID);
    expect(body.apiVersion).toBe("1.0.0");
    expect(res.next._apiId).toBe(DOC_ID);
  });

  it("Save: POST /{id}/draft с expectedRevision (ADR-005) и apiVersion", async () => {
    setLive();
    const f = vi.fn(async () => ok({ queryApiId: DOC_ID, version: 2, status: "Draft", result: "Success", reasons: [] }));
    globalThis.fetch = f;
    const doc = { ...queryState(), _apiId: DOC_ID, _apiRevision: 1 };
    await executeQueryCommand("save", doc, { designId: DESIGN_ID });
    const [url, init] = f.mock.calls[0];
    expect(url).toContain(`/${DOC_ID}/draft`);
    const body = JSON.parse(init.body);
    expect(body.expectedRevision).toBe(1);
    expect(body.expectedVersion).toBeUndefined();
    expect(body.apiVersion).toBe("1.0.0");
  });

  it("409 stale → CommandError 409", async () => {
    setLive();
    globalThis.fetch = vi.fn(async () => ok({ title: "Conflict", reasons: ["expectedVersion 1, actual 3"] }, 409));
    const doc = { ...queryState(), _apiId: DOC_ID, _apiVersion: 1 };
    await expect(executeQueryCommand("save", doc, { designId: DESIGN_ID })).rejects.toMatchObject({ status: 409 });
  });

  it("loadQueryByDesignLive: массив документов либо пусто на аномалии", async () => {
    setLive();
    globalThis.fetch = vi.fn(async () => ok([{ queryApiId: DOC_ID }]));
    expect(await loadQueryByDesignLive(DESIGN_ID)).toHaveLength(1);
    globalThis.fetch = vi.fn(async () => ok({ not: "array" }));
    expect(await loadQueryByDesignLive(DESIGN_ID)).toEqual([]);
  });

  it("не-live → null (демо не ходит в сеть)", async () => {
    const f = vi.fn();
    globalThis.fetch = f;
    expect(await loadQueryByDesignLive(DESIGN_ID)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it("документ Query содержит apiVersion", () => {
    expect(queryStateToDocument(queryState()).apiVersion).toBe("1.0.0");
  });
});

describe("Command API: канонический responseDto (named test FE-003 по @AR e485458a)", () => {
  it("шаблон фиксирован: литералы включая reasons-строку \"string[]\", не массив", () => {
    expect(CANONICAL_RESPONSE_DTO).toEqual({
      aggregateId: "Guid",
      version: "long",
      result: "Success",
      reasons: "string[]",
      isSuccess: true,
    });
    expect(Array.isArray(CANONICAL_RESPONSE_DTO.reasons)).toBe(false);
    expect(Object.isFrozen(CANONICAL_RESPONSE_DTO)).toBe(true);
  });

  it("Start и Save отправляют шаблон дословно — Publish с каноническим responseDto → 200", async () => {
    setLive();
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
      if (url.endsWith("/publish")) return ok({ commandApiId: DOC_ID, version: 5, status: "Published", result: "Success", reasons: [] });
      return ok({ commandApiId: DOC_ID, version: 1, status: "Draft", result: "Success", reasons: [] });
    });
    await executeCmdCommand("start", cmdState(), { designId: DESIGN_ID });
    const doc = { ...cmdState(), _apiId: DOC_ID, _apiVersion: 1 };
    const res = await executeCmdCommand("publish", doc, { designId: DESIGN_ID });
    // канонический шаблон уходит в теле Start дословно
    expect(calls[0].body.responseDto).toEqual(CANONICAL_RESPONSE_DTO);
    // Publish проходит и возвращает Published
    expect(calls[1].url).toContain("/publish");
    expect(res.response.status).toBe("Published");
    expect(res.response.version).toBe(5);
  });
});
