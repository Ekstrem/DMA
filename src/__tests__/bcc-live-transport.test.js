import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeCommand, saveCanvas } from "../lib/commands-api.js";
import { initBC } from "../lib/schema.js";

/**
 * ДЕФЕКТ, живший с FE-002 (6102e33) по 2026-12-12: executeCommand для BCC ВСЕГДА шёл в mockEngine —
 * вкладка 1 в live-режиме не отправляла НИ ОДНОГО запроса в сервис. Кнопка «Сохранить черновик» рисовала
 * версию из мока. Другие канвасы имели ветку `if (liveOn())`, BCC — нет (0 упоминаний liveOn в файле).
 * Найдено при закрытии FE-021: клик по Save → 0 POST.
 *
 * Эти тесты поднимают live-режим (localStorage с адресом и ключом) и перехватывают fetch:
 * проверяют, что запрос УХОДИТ на край bounded-contexts с ожидаемым путём и телом, и что ответ сервиса
 * (aggregateId/version/status) попадает в форму. Это то, чего не было: транспорт, а не мок.
 */
const BASE = "https://gw.example/api/v1/bounded-contexts";
const KEY = "test-key-not-a-secret";

function installStorage(init = {}) {
  const m = new Map(Object.entries(init));
  vi.stubGlobal("localStorage", {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  });
  return m;
}
// liveJson читает ответ через text() и парсит сам — заглушка обязана давать текст, не только json()
const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
const bc = (over = {}) => ({ ...initBC(), name: "Board", purpose: "p", project: "DTF", _apiId: "agg-1", _apiVersion: 3, _apiStatus: "Draft", _designId: "d-1", ...over });

describe("BCC live-транспорт (этап 2): вкладка 1 пишет в сервис, а не в мок", () => {
  let calls;
  beforeEach(() => {
    installStorage({ "bcApi.baseUrl": BASE, "bcApi.apiKey": KEY });
    calls = [];
    vi.stubGlobal("fetch", vi.fn(async (url, opts) => {
      calls.push({ url: String(url), method: opts?.method, headers: opts?.headers, body: opts?.body ? JSON.parse(opts.body) : null });
      return ok({ aggregateId: "agg-1", designId: "d-1", version: 4, status: "Draft", result: "Success", reasons: [] });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("save: УХОДИТ POST на край /bounded-contexts/{id}/draft с expectedRevision и ключом", async () => {
    const r = await saveCanvas(bc(), { designId: "d-1" });
    expect(calls).toHaveLength(1);
    const c = calls[0];
    expect(c.method).toBe("POST");
    expect(c.url).toBe(`${BASE}/agg-1/draft`);
    expect(c.body.expectedRevision).toBe(3);
    expect(c.body.name).toBe("Board");
    expect(c.headers["X-Gravitee-Api-Key"]).toBe(KEY);
    // ответ сервиса → форма
    expect(r.next._apiVersion).toBe(4);
    expect(r.next._apiStatus).toBe("Draft");
    expect(r.next._apiId).toBe("agg-1");
  });

  it("save: sourceFields владельца реально уходят в теле (FE-021 — то, что раньше «сохранялось» в мок)", async () => {
    await saveCanvas(bc(), { designId: "d-1" });
    expect(calls[0].body.sourceFields).toEqual({ project: "DTF" });
  });

  it("start (нет _apiId): POST на край /bounded-contexts с designId", async () => {
    const r = await saveCanvas(bc({ _apiId: undefined, _apiVersion: undefined }), { designId: "d-new" });
    expect(calls[0].url).toBe(BASE);
    expect(calls[0].body.designId).toBe("d-new");
    expect(r.next._designId).toBe("d-1");
  });

  it("deprecate: тело {expectedRevision, reason}; revise/publish: {expectedRevision}", async () => {
    await executeCommand("deprecate", bc(), { designId: "d-1", reason: "устарел" });
    await executeCommand("revise", bc(), { designId: "d-1" });
    expect(calls[0].url).toBe(`${BASE}/agg-1/deprecate`);
    expect(calls[0].body).toEqual({ expectedRevision: 3, reason: "устарел" });
    expect(calls[1].url).toBe(`${BASE}/agg-1/revise`);
    expect(calls[1].body).toEqual({ expectedRevision: 3 });
  });

  it("ошибка сервиса не подменяется моком: 400 с причинами пробрасывается как CommandError", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ reasons: ["validation: name is required"] }), { status: 400, headers: { "Content-Type": "application/json" } })));
    await expect(saveCanvas(bc(), { designId: "d-1" })).rejects.toMatchObject({ status: 400 });
  });

  it("НЕГАТИВНЫЙ КОНТРОЛЬ (сам дефект): без live-режима запросов НЕТ — отвечает мок", async () => {
    installStorage({});
    // в мок-режиме документ надо сначала создать (start) — иначе мок честно ответит «Canvas not found»
    const r = await saveCanvas(bc({ _apiId: undefined, _apiVersion: undefined }), { designId: "d-1" });
    expect(calls).toHaveLength(0); // мок не ходит в сеть
    expect(r.response.status).toBe("Draft"); // и при этом «отвечает» — ровно поэтому дефект был невидим в UI
  });
});
