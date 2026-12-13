import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * FE-002 этап 2, ПУТЬ 2 (клиент): живой транспорт ADC.
 * Пять команд через Gravitee по 3-command-api ADC 0.1 и чтение by-design по 4-query-api.
 * Мок-движок остаётся для демо/снимок-режима; живой путь включается только при Base URL + ключе.
 */

import {
  executeAggCommand,
  saveAggregateDesign,
  loadAggregateByDesignLive,
  aggStateToDocument,
  CommandError,
} from "../lib/agg-api";
import { SETTINGS_KEYS } from "../lib/registry-api";
import { initAgg } from "../lib/schema";

const BCC_BASE = "https://edge.example/api/v1/bounded-contexts";
const ADC_BASE = "https://edge.example/api/v1/aggregate-designs";
const DOC_ID = "11111111-1111-4111-8111-111111111111";
const DESIGN_ID = "22222222-2222-4222-8222-222222222222";

let store;

const setLive = (on) => {
  if (on) {
    localStorage.setItem(SETTINGS_KEYS.baseUrl, BCC_BASE);
    localStorage.setItem(SETTINGS_KEYS.apiKey, "test-key");
  }
};

const okResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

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

describe("ADC live: не-live режим не ходит в сеть (мок-движок)", () => {
  it("без Base URL/ключа команда идёт в мок, fetch не вызывается", async () => {
    const f = vi.fn();
    globalThis.fetch = f;
    const res = await executeAggCommand("start", { ...initAgg(), createdWhen: "2026-12-10T10:00:00.000Z", name: "Probe" }, { designId: DESIGN_ID, aggregateKey: "Probe" });
    expect(res.response).toBeTruthy();
    expect(f).not.toHaveBeenCalled();
  });
});

describe("ADC live: пять команд через Gravitee", () => {
  // как реальная форма: createdWhen задан при создании формы (обязателен в DTO, но клиент его не выдумывает при отправке)
  const baseState = () => ({ ...initAgg(), createdWhen: "2026-12-10T10:00:00.000Z", name: "Probe", description: "d" });

  it("Start: POST на /api/v1/aggregate-designs с designId+aggregateKey и телом документа", async () => {
    setLive(true);
    const f = vi.fn(async () => okResponse({ aggregateDesignId: DOC_ID, designId: DESIGN_ID, aggregateKey: "Probe", version: 1, status: "Draft", result: "Success", reasons: [] }));
    globalThis.fetch = f;
    const res = await executeAggCommand("start", baseState(), { designId: DESIGN_ID, aggregateKey: "Probe" });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(ADC_BASE);
    expect(init.method).toBe("POST");
    expect(init.headers["X-Gravitee-Api-Key"]).toBe("test-key");
    const body = JSON.parse(init.body);
    expect(body.designId).toBe(DESIGN_ID);
    expect(body.aggregateKey).toBe("Probe");
    expect(body.name).toBe("Probe");
    expect(body.createdWhen).toBeTruthy(); // обязателен в DTO
    expect(res.response).toMatchObject({ version: 1, status: "Draft" });
    expect(res.next._apiId).toBe(DOC_ID);
    expect(res.next._apiVersion).toBe(1);
    expect(res.next._apiStatus).toBe("Draft");
  });

  it("Save по id существующего документа идёт в /draft с expectedRevision из состояния, не из списка", async () => {
    setLive(true);
    const f = vi.fn(async () => okResponse({ aggregateDesignId: DOC_ID, version: 2, status: "Draft", result: "Success", reasons: [] }));
    globalThis.fetch = f;
    const doc = { ...baseState(), _apiId: DOC_ID, _apiVersion: 1 };
    await saveAggregateDesign(doc, { designId: DESIGN_ID });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe(`${ADC_BASE}/${DOC_ID}/draft`);
    expect(JSON.parse(init.body).expectedRevision).toBe(1);
  });

  it("Publish/Revise/Deprecate: POST /{id}/{команда}; у Deprecate — reason", async () => {
    setLive(true);
    const calls = [];
    globalThis.fetch = vi.fn(async (url, init) => {
      calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
      return okResponse({ aggregateDesignId: DOC_ID, version: 5, status: "Published", result: "Success", reasons: [] });
    });
    const doc = { ...baseState(), _apiId: DOC_ID, _apiVersion: 4 };
    await executeAggCommand("publish", doc, { designId: DESIGN_ID });
    await executeAggCommand("revise", doc, { designId: DESIGN_ID });
    await executeAggCommand("deprecate", doc, { designId: DESIGN_ID, reason: "готово" });
    expect(calls.map((c) => c.url)).toEqual([
      `${ADC_BASE}/${DOC_ID}/publish`,
      `${ADC_BASE}/${DOC_ID}/revise`,
      `${ADC_BASE}/${DOC_ID}/deprecate`,
    ]);
    expect(calls[0].body.expectedRevision).toBe(4);
    expect(calls[2].body.reason).toBe("готово");
  });

  it("400 от сервиса → CommandError 400 с причинами (видно, чего не хватает для Publish)", async () => {
    setLive(true);
    globalThis.fetch = vi.fn(async () => okResponse({ title: "Validation", reasons: ["commands: at least one Handled Command is required"] }, 400));
    const doc = { ...baseState(), _apiId: DOC_ID, _apiVersion: 4 };
    await expect(executeAggCommand("publish", doc, { designId: DESIGN_ID })).rejects.toMatchObject({ status: 400 });
    await expect(executeAggCommand("publish", doc, { designId: DESIGN_ID })).rejects.toThrow(/Handled Command/);
  });

  it("409 stale → CommandError 409, не молчаливый успех", async () => {
    setLive(true);
    globalThis.fetch = vi.fn(async () => okResponse({ title: "Conflict", reasons: ["expectedRevision 2, actual 5"] }, 409));
    const doc = { ...baseState(), _apiId: DOC_ID, _apiVersion: 2 };
    await expect(executeAggCommand("save", doc, { designId: DESIGN_ID })).rejects.toMatchObject({ status: 409 });
  });

  it("сеть недоступна → CommandError 0 с понятным текстом", async () => {
    setLive(true);
    globalThis.fetch = vi.fn(async () => { throw new Error("offline"); });
    await expect(executeAggCommand("save", { ...baseState(), _apiId: DOC_ID, _apiVersion: 1 }, { designId: DESIGN_ID })).rejects.toBeInstanceOf(CommandError);
  });

  it("Save без id → CommandError 0 (сначала Start), сеть не дёргается", async () => {
    setLive(true);
    const f = vi.fn();
    globalThis.fetch = f;
    await expect(executeAggCommand("save", baseState(), { designId: DESIGN_ID })).rejects.toThrow(/сначала Start/);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("ADC live: чтение by-design для загрузки документа выбранного контекста", () => {
  it("массив → документы; не-массив (аномалия) → пусто, чужой документ не подставляется", async () => {
    setLive(true);
    const doc = { ...aggStateToDocument({ ...initAgg(), createdWhen: "2026-12-10T10:00:00.000Z", name: "Probe" }), aggregateDesignId: DOC_ID, designId: DESIGN_ID, status: "Draft", version: 3 };
    globalThis.fetch = vi.fn(async () => okResponse([doc]));
    const list = await loadAggregateByDesignLive(DESIGN_ID);
    expect(list).toHaveLength(1);
    expect(globalThis.fetch.mock.calls[0][0]).toBe(`${ADC_BASE}/by-design/${DESIGN_ID}`);

    globalThis.fetch = vi.fn(async () => okResponse({ not: "array" }));
    expect(await loadAggregateByDesignLive(DESIGN_ID)).toEqual([]);
  });

  it("не-live → null (демо/снимок не читает сеть)", async () => {
    const f = vi.fn();
    globalThis.fetch = f;
    expect(await loadAggregateByDesignLive(DESIGN_ID)).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });
});
