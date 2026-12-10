import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * FE-001 этап 2 (write через шлюз) и пожелание владельца 2026-12-10 (группировка вкладки 0
 * по субдоменам). Оба поведения проверяются на реальных данных снимка и на моке шлюза.
 */

import { groupBySubdomain, subdomainKeyOf, SUBDOMAIN_LABEL } from "../lib/registry-flow";
import { probeWriteSupport, resetWriteSupportCache, isLiveMode, SETTINGS_KEYS } from "../lib/registry-api";
import { SNAPSHOT_DOCUMENTS, DEMO_CHAT } from "../lib/snapshot-api";

/* ── Группировка по субдоменам ─────────────────────────────────────────── */

describe("Вкладка 0: группировка по субдоменам (пожелание владельца)", () => {
  const all = [...SNAPSHOT_DOCUMENTS, DEMO_CHAT];

  it("ключ субдомена: classification в нижнем регистре; demo → demo; неизвестное → «не указан»", () => {
    expect(subdomainKeyOf({ classification: "Core" })).toBe("core");
    expect(subdomainKeyOf({ classification: "supporting" })).toBe("supporting");
    expect(subdomainKeyOf({ classification: "Generic" })).toBe("generic");
    expect(subdomainKeyOf({ classification: null })).toBe("");
    expect(subdomainKeyOf({ classification: "Weird" })).toBe("");
    expect(subdomainKeyOf({ demo: true, classification: "Core" })).toBe("demo");
  });

  it("порядок групп канонический: Core → Supporting → Generic → не указан → демо", () => {
    const titles = groupBySubdomain(all).map((g) => g.title);
    const idx = (t) => titles.indexOf(t);
    expect(idx(SUBDOMAIN_LABEL.core)).toBeLessThan(idx(SUBDOMAIN_LABEL.supporting));
    expect(idx(SUBDOMAIN_LABEL.supporting)).toBeLessThan(idx(SUBDOMAIN_LABEL.generic));
    expect(titles[titles.length - 1]).toBe(SUBDOMAIN_LABEL.demo); // демо всегда последним
  });

  it("на реальном снимке: 16 контекстов разложены по 3 субдоменам + демо, ни один не потерян", () => {
    const groups = groupBySubdomain(all);
    const keys = groups.map((g) => g.key);
    expect(keys).toEqual(["core", "supporting", "generic", "demo"]);
    const counts = Object.fromEntries(groups.map((g) => [g.key, g.items.length]));
    expect(counts).toEqual({ core: 2, supporting: 11, generic: 3, demo: 1 });
    expect(groups.reduce((n, g) => n + g.items.length, 0)).toBe(all.length); // 17, потерь нет
  });

  it("каждая группа содержит только свои контексты (ключ совпадает у всех элементов)", () => {
    for (const g of groupBySubdomain(all)) {
      for (const it of g.items) expect(subdomainKeyOf(it)).toBe(g.key);
    }
  });

  it("поиск не ломает группировку: пустые группы не рисуются", () => {
    const onlyCore = all.filter((i) => subdomainKeyOf(i) === "core");
    const groups = groupBySubdomain(onlyCore);
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe("core");
    expect(groupBySubdomain([])).toEqual([]);
  });

  it("контекст с незаполненным classification попадает в «не указан», а не теряется", () => {
    const groups = groupBySubdomain([{ name: "Без субдомена", classification: "" }, ...all]);
    const unknown = groups.find((g) => g.key === "");
    expect(unknown.items).toHaveLength(1);
    expect(unknown.items[0].name).toBe("Без субдомена");
  });
});

/* ── Доступность записи: пробный POST, а не preflight OPTIONS ─────────────
 * `Access-Control-Allow-Methods` не экспонируется шлюзом (Expose-Headers: content-type,
 * www-authenticate), поэтому из браузера OPTIONS-заголовок не читается — проверено на живом
 * стенде. Признак — ответ сервиса на заведомо неполное тело `{}`: 400 = write дошёл.
 */

describe("FE-001 этап 2: write доступен по факту ответа сервиса на пробный POST", () => {
  const realFetch = globalThis.fetch;
  let store = {};

  beforeEach(() => {
    store = {};
    globalThis.localStorage = {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    };
    resetWriteSupportCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    delete globalThis.localStorage;
    resetWriteSupportCache();
  });

  const setLive = () => {
    localStorage.setItem(SETTINGS_KEYS.baseUrl, "https://edge.example/api/v1/bounded-contexts");
    localStorage.setItem(SETTINGS_KEYS.apiKey, "test-key");
  };
  const resp = (status) => new Response(null, { status, headers: { "Access-Control-Allow-Origin": "http://127.0.0.1:5180" } });

  it("не live-режим → write недоступен (в сеть не стучимся)", async () => {
    const f = vi.fn();
    globalThis.fetch = f;
    expect(await probeWriteSupport()).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it("сервис ответил 400 на пробный POST (валидация) → write открыт (как после DO-002)", async () => {
    setLive();
    globalThis.fetch = vi.fn(async () => resp(400));
    expect(isLiveMode()).toBe(true);
    expect(await probeWriteSupport()).toBe(true);
  });

  it("405 Method Not Allowed → write закрыт шлюзом (поведение preview до DO-002)", async () => {
    setLive();
    globalThis.fetch = vi.fn(async () => resp(405));
    expect(await probeWriteSupport()).toBe(false);
  });

  it("401/403 → запись недоступна (проблема доступа, а не маршрута)", async () => {
    setLive();
    for (const st of [401, 403]) {
      resetWriteSupportCache();
      globalThis.fetch = vi.fn(async () => resp(st));
      expect(await probeWriteSupport(), `HTTP ${st}`).toBe(false);
    }
  });

  it("404/501 → write закрыт; 200/201/409/422 → открыт", async () => {
    setLive();
    for (const st of [404, 501]) {
      resetWriteSupportCache();
      globalThis.fetch = vi.fn(async () => resp(st));
      expect(await probeWriteSupport(), `HTTP ${st}`).toBe(false);
    }
    for (const st of [200, 201, 409, 422]) {
      resetWriteSupportCache();
      globalThis.fetch = vi.fn(async () => resp(st));
      expect(await probeWriteSupport(), `HTTP ${st}`).toBe(true);
    }
  });

  it("сеть/CORS недоступны → read-only, без исключения (UI не падает)", async () => {
    setLive();
    globalThis.fetch = vi.fn(async () => { throw new Error("network down"); });
    expect(await probeWriteSupport()).toBe(false);
  });

  it("кэш на сессию: повторный вызов не делает второй запрос; force перепроверяет", async () => {
    setLive();
    const f = vi.fn(async () => resp(400));
    globalThis.fetch = f;
    await probeWriteSupport();
    await probeWriteSupport();
    expect(f).toHaveBeenCalledTimes(1);
    await probeWriteSupport({ force: true });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("пробный запрос: POST с телом {} на Base URL, с ключом; тело неполное — документ не создаётся", async () => {
    setLive();
    const f = vi.fn(async () => resp(400));
    globalThis.fetch = f;
    await probeWriteSupport();
    const [url, init] = f.mock.calls[0];
    expect(url).toContain("/api/v1/bounded-contexts");
    expect(init.method).toBe("POST");
    expect(init.body).toBe("{}");
    expect(init.headers["X-Gravitee-Api-Key"]).toBe("test-key");
    expect(JSON.parse(init.body)).toEqual({}); // пустое тело: required designId/name не выполнены
  });
});
