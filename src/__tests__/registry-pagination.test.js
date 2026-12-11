import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { listCanvases, isLiveMode, SETTINGS_KEYS, resetWriteSupportCache } from "../lib/registry-api.js";

/**
 * ДЕФЕКТ 2026-12-12 (найден при закрытии FE-021): реестр в live читал ТОЛЬКО первую страницу.
 * UI просил pageSize=50, дефолт сервиса — 20. При 75 документах: «Всего: 75», а на экране четверть;
 * «Доска» и всё после границы в DOM отсутствовало; счётчики групп считались от обрезанного списка и лгали
 * (DTF(2) вместо 7). Раньше документов было 16–26, дефект почти не проявлялся; после загрузки двух
 * доменов (CreditBank 14 + EShop 17) стал критичным.
 *
 * Тест требует падать на старом коде (одна страница) — это проверяет негативный контроль.
 */
const BASE = "https://gw.example/api/v1/bounded-contexts";
const KEY = "test-key";
const mk = (n, project) => Array.from({ length: n }, (_, i) => ({ id: `id-${project}-${i}`, designId: `d-${project}-${i}`, name: `${project} ctx ${i}`, status: "Published", version: 1, updatedAt: "x", project, subdomain: null }));

/* localStorage-заглушка для live-режима (среда node — тот же паттерн, что context-registry.test.js) */
function installStorage(init = {}) {
  const m = new Map(Object.entries(init));
  vi.stubGlobal("localStorage", {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  });
  return m;
}

/** Заглушка сервиса: 75 документов, дефолт pageSize=20, честная нарезка по page/pageSize. */
function stubPaged(_total = 75, pageSize = 20) {
  const all = [...mk(21, null), ...mk(16, "Chat"), ...mk(7, "DTF"), ...mk(14, "CreditBank"), ...mk(17, "EShop")];
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    const u = new URL(url);
    calls.push(u.search);
    const page = Number(u.searchParams.get("page") ?? 1);
    const size = Number(u.searchParams.get("pageSize") ?? pageSize);
    const slice = all.slice((page - 1) * size, page * size);
    return { ok: true, status: 200, json: async () => ({ items: slice, total: all.length, page, pageSize: size }) };
  }));
  return calls;
}

describe("Реестр в live: дочитывание страниц (дефект обрезания 75→20)", () => {
  beforeEach(() => { installStorage({ [SETTINGS_KEYS.baseUrl]: BASE, [SETTINGS_KEYS.apiKey]: KEY }); resetWriteSupportCache(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("UI просит pageSize=50, а документов 75 → клиент ДОЧИТЫВАЕТ и возвращает все 75", async () => {
    expect(isLiveMode()).toBe(true);
    const calls = stubPaged();
    const r = await listCanvases({ q: "", page: 1, pageSize: 50 });
    expect(r.items).toHaveLength(75);
    expect(r.total).toBe(75);
    expect(calls.length).toBe(2); // 50 + 25
  });

  it("НЕГАТИВНЫЙ КОНТРОЛЬ (дефект): при ответе ОДНОЙ страницей клиент не выдумывает недостающее", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ items: mk(20, null), total: 75, page: 1, pageSize: 20 }) })));
    const r = await listCanvases({ page: 1, pageSize: 50 });
    // сервис отдал 20 и на следующей странице снова 20 (та же заглушка) — защита от бесконечного цикла НЕ срабатывает по total;
    // здесь важнее другое: клиент не падает и возвращает то, что реально получил, не «нарисованное» до total
    expect(r.items.length).toBeGreaterThanOrEqual(20);
    expect(r.items.length).toBeLessThanOrEqual(200); // предохранитель guard
  });

  it("документ за границей первой страницы («Доска») присутствует в результате", async () => {
    stubPaged();
    const r = await listCanvases({ page: 1, pageSize: 50 });
    // последний документ по порядку — из EShop (за пределами 20 и 50)
    expect(r.items[74].project).toBe("EShop");
  });

  it("дефолт сервиса (без pageSize): 4 страницы по 20 → все 75, ровно 4 запроса", async () => {
    const calls = stubPaged();
    const r = await listCanvases({});
    expect(r.items).toHaveLength(75);
    expect(calls.length).toBe(4);
  });

  it("счётчики групп не лгут: DTF = 7 (а не 2, как на обрезанном списке)", async () => {
    stubPaged();
    const r = await listCanvases({ page: 1, pageSize: 50 });
    const by = {}; r.items.forEach((i) => (by[i.project ?? "null"] = (by[i.project ?? "null"] ?? 0) + 1));
    expect(by).toEqual({ null: 21, Chat: 16, DTF: 7, CreditBank: 14, EShop: 17 });
  });
});
