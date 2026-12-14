import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { snapshotAggregatesOf } from "../lib/agg-from-snapshot.js";

/**
 * Вкладка 0 — поток «выбрать существующий или создать новый» (FE-006) + read-часть BCC (FE-007).
 * Контракт: docs/arch/design/bounded-context-canvas/4-query-api.md §2–§3, §6; 3-command-api.md §4.
 *
 * Логика вынесена в чистый контроллер registry-flow.js; тесты проверяют ровно требования FE-007:
 *   реестр GET + total/loading/empty/error/401; ключ в X-Gravitee-Api-Key; документ GET /{id}
 *   и маппинг CanvasDetailResponse по §4; Выбрать не вызывает Start; Создать только готовит designId;
 *   status/version как есть; мок-документ не подставляется для реальных записей.
 */

import { createRegistryController, startCalls, registerStart, INITIAL_TAB, TAB_ORDER, EXPORT_TARGET, registryModeLabel } from "../lib/registry-flow";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { listCanvases, getCanvas, detailToBcState, isLiveMode, setSettings, SETTINGS_KEYS } from "../lib/registry-api";
import { SNAPSHOT_META } from "../lib/snapshot-api";

/* ── localStorage-заглушка для live-режима ─────────────────────── */
function installStorage(init = {}) {
  const m = new Map(Object.entries(init));
  vi.stubGlobal("localStorage", {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  });
  return m;
}

const BASE = "https://stand.example/api/v1/bounded-contexts";
const KEY = "test-key-not-a-secret";

const DETAIL = {
  id: "11111111-1111-4111-8111-111111111111",
  designId: "11111111-1111-4111-8111-111111111111",
  name: "Billing",
  purpose: "Счета",
  classification: "Core",
  role: "Execution",
  status: "Draft",
  version: 7,
  updatedAt: "2026-12-09T10:00:00Z",
  inbound: [{ who: "UI", what: "IssueInvoice", format: "HTTP POST" }],
  outbound: [{ whom: "Notification", what: "InvoiceIssued", format: "Event Bus" }],
  language: [{ term: "Invoice", definition: "Счёт" }],
  decisions: [{ text: "Только один активный счёт" }],
  assumptions: [{ text: "Валюта одна" }],
  relationships: [{ targetContext: "Notification", pattern: "CustomerSupplier" }],
};

function makeState() {
  const loaded = { agg: 0, cmd: 0, mv: 0, query: 0, toasts: [] };
  const s = {
    designId: null,
    tab: INITIAL_TAB,
    bc: null,
    aggV: null,
    cmdV: null,
    mvV: null,
    queryV: null,
    loaded,
    setDesignId(v) { this.designId = v; },
    setTab(v) { this.tab = v; },
    setBc(v) { this.bc = v; },
    setAgg(v) { loaded.agg++; this.aggV = v; },
    setCmd(v) { loaded.cmd++; this.cmdV = v; },
    setMv(v) { loaded.mv++; this.mvV = v; },
    setQuery(v) { loaded.query++; this.queryV = v; },
    showToast(m) { loaded.toasts.push(m); },
  };
  return s;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* ═══════════════════════════════════════════════════════════════════
   FE-006 (мок-режим)
   ═══════════════════════════════════════════════════════════════════ */

describe("вкладка 0 — базовый поток (демо-режим)", () => {
  beforeEach(() => installStorage({}));

  it("вкладка 0 открывается первой", () => {
    expect(INITIAL_TAB).toBe("ctx");
  });

  it("Выбрать ставит designId из карточки и НЕ вызывает Start (4-query-api §6.2)", async () => {
    // реальный документ снимка (FE-011): полный → detailToBcState, тот же маппинг, что в live
    const { items } = await listCanvases({ q: "Партнёры" });
    const s = makeState();
    const before = startCalls();
    expect(await createRegistryController(s).selectItem(items[0])).toBe(true);
    expect(s.designId).toBe(items[0].designId);
    expect(s.tab).toBe("bc");
    expect(startCalls()).toBe(before);
    expect(s.bc.name).toBe("Партнёры (Partners)");
    // Демо других вкладок НЕ подставляется. Вкладка 2 с 2026-12-10 18:2x заполняется агрегатом КОНТЕКСТА
    // из снимка 03-ddd (материализованное представление) — редактируемая форма, не текст документа;
    // Command/Query/MV — пустые формы с contextName выбранного контекста.
    // Снимок ADC периодически пересобирается (@DO e76cfa8: 50 активных агрегатов, project у всех), поэтому
    // проверяем ПРАВИЛО, а не конкретное имя: если для контекста в снимке есть агрегаты — форма заполняется
    // первым из них и помечается _fromSnapshot; если нет — форма остаётся пустой, но контекст проставлен.
    const snapForCtx = snapshotAggregatesOf("Партнёры (Partners)");
    if (snapForCtx.length) {
      expect(s.aggV.name).toBeTruthy();
      expect(s.aggV._fromSnapshot).toBe(true);
    } else {
      expect(s.aggV._fromSnapshot).toBeFalsy();
    }
    for (const k of ["cmdV", "mvV", "queryV"]) {
      expect(s[k].contextName, `${k}.contextName`).toBe("Партнёры (Partners)");
    }
  });

  it("Выбрать Chat загружает демо-документ и все 5 канвасов", async () => {
    const { items } = await listCanvases({ q: "Chat" });
    const s = makeState();
    await createRegistryController(s).selectItem(items[0]);
    expect(s.bc.inbound.length).toBeGreaterThan(0);
    expect(s.loaded.agg + s.loaded.cmd + s.loaded.mv + s.loaded.query).toBe(4);
  });

  it("Создать даёт новый designId (UUID v4), чистый канвас и открывает вкладку 1", () => {
    const s = makeState();
    createRegistryController(s).create();
    expect(s.designId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(s.tab).toBe("bc");
    expect(s.bc.name).toBe("");
  });

  it("на вкладке 0 нет экспорта", () => {
    expect(EXPORT_TARGET("ctx")).toBeNull();
    expect(EXPORT_TARGET("bc")).toBe("bc");
  });

  it("канонический порядок: 4 = Query API, 5 = MV", () => {
    expect(TAB_ORDER).toEqual(["ctx", "bc", "agg", "cmd", "query", "mv", "prof"]); // 6 = профиль развёртывания
  });

  it("источник в форме CanvasListResponse: total полный после фильтра, не размер страницы", async () => {
    const r = await listCanvases({ page: 1, pageSize: 1 });
    expect(r.items.length).toBe(1);
    expect(r.total).toBe(SNAPSHOT_META.count + 1); // реестр снимка + демо Chat (FE-011)
    expect(r.page).toBe(1);
    expect(r.pageSize).toBe(1);
  });

  it("пустой результат — total 0, items [], не ошибка", async () => {
    const r = await listCanvases({ q: "нет такого" });
    expect(r.total).toBe(0);
    expect(r.items).toEqual([]);
  });
});

/* ═══════════════════════════════════════════════════════════════════
   FE-007 (live-режим через Gravitee, fetch замокан)
   ═══════════════════════════════════════════════════════════════════ */

function mockFetch(impl) {
  const calls = [];
  const f = vi.fn(async (url, opts) => {
    calls.push({ url, opts });
    return impl(url, opts);
  });
  vi.stubGlobal("fetch", f);
  return calls;
}
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

describe("FE-007: реестр по GET через Gravitee", () => {
  beforeEach(() => installStorage({ [SETTINGS_KEYS.baseUrl]: BASE, [SETTINGS_KEYS.apiKey]: KEY }));

  it("live-режим включается только при Base URL И ключе; без ключа — демо", () => {
    expect(isLiveMode()).toBe(true);
    setSettings({ apiKey: "" });
    expect(isLiveMode()).toBe(false);
  });

  it("метка режима: live — «preview · live», иначе — «snapshot · <дата> · <count>» (FE-011)", () => {
    expect(registryModeLabel(true)).toBe("preview · live");
    // дата снимка берётся ИЗ ДАННЫХ, а не хардкодом: снимок обновляется, и хардкод «2026-12-10» ловил
    // не регресс, а устаревшую дату
    // метка теперь печатает ВРЕМЯ снимка (@LM af797f8e), а не только дату
    expect(registryModeLabel(false, SNAPSHOT_META)).toBe(`snapshot · ${String(SNAPSHOT_META.fetchedAt).slice(0, 16).replace("T", " ")}Z · ${SNAPSHOT_META.count}`);
    expect(registryModeLabel(false, SNAPSHOT_META)).not.toMatch(/live|демо/i);
    expect(isLiveMode()).toBe(true); // в live-режиме метка preview показывается
  });

  it("дефолтного хоста localhost:5000 в реестровом клиенте нет; без Base URL — демо, не localhost", () => {
    const src = readFileSync(fileURLToPath(new URL("../lib/registry-api.js", import.meta.url)), "utf8");
    expect(src).not.toMatch(/localhost:5000/);
    setSettings({ baseUrl: "" });
    expect(isLiveMode()).toBe(false);
  });

  it("старая ApiPanel (sectional-клиент, POST) не монтируется в read-only preview", () => {
    const app = readFileSync(fileURLToPath(new URL("../App.jsx", import.meta.url)), "utf8");
    expect(app).not.toMatch(/<ApiPanel/);
    expect(app).not.toMatch(/import ApiPanel/);
  });

  it("реестр: GET {base}?q=&page=1&pageSize=50, ключ в X-Gravitee-Api-Key, без localhost:5000", async () => {
    const calls = mockFetch(() => json(200, { items: [DETAIL], total: 1, page: 1, pageSize: 50 }));
    const r = await listCanvases({ q: "", page: 1, pageSize: 50 });
    expect(r.total).toBe(1);
    expect(calls.length).toBe(2); // список + детали карточки (project/subdomain — поля документа, FE-013)
    const { url, opts } = calls[0];
    expect(url).toBe(`${BASE}?page=1&pageSize=50`);
    expect(url).not.toMatch(/localhost:5000/);
    expect(url).not.toMatch(/bounded-context(\?|\/|$)/); // нет singular sectional-путей
    expect(opts.method).toBe("GET");
    expect(opts.headers["X-Gravitee-Api-Key"]).toBe(KEY);
    expect(calls[1].url).toBe(`${BASE}/${DETAIL.id}`); // дочтение project/subdomain для группировки
    expect(calls[1].opts.headers["X-Gravitee-Api-Key"]).toBe(KEY);
  });

  it("FE-013 (live): карточка enriched project/subdomain из деталей; ошибка деталей не роняет реестр", async () => {
    mockFetch((url) =>
      url === `${BASE}?page=1&pageSize=50`
        ? json(200, { items: [{ ...DETAIL, id: "a" }, { ...DETAIL, id: "b" }], total: 2, page: 1, pageSize: 50 })
        : url.endsWith("/a")
          ? json(200, { ...DETAIL, project: "DTF", subdomain: "Chat" })
          : json(500, { message: "boom" })
    );
    const r = await listCanvases({ page: 1, pageSize: 50 });
    expect(r.items[0]).toMatchObject({ id: "a", project: "DTF", subdomain: "Chat" });
    expect(r.items[1]).toMatchObject({ id: "b" }); // без полей → честно в «Проект не указан»
    expect(r.items[1].project).toBeUndefined();
  });

  it("канон b28dc4f: список сам отдал project+subdomain → деталей НЕ дочитываем (0 запросов)", async () => {
    const calls = mockFetch(() =>
      json(200, {
        items: [
          { ...DETAIL, id: "a", project: "DTF", subdomain: null },
          { ...DETAIL, id: "b", project: "Chat", subdomain: "Интимное здоровье" },
        ],
        total: 2,
        page: 1,
        pageSize: 50,
      })
    );
    const r = await listCanvases({ page: 1, pageSize: 50 });
    expect(calls.length).toBe(1); // только список — обход снят сам
    expect(r.detailFetches).toBe(0);
    expect(r.items[0]).toMatchObject({ id: "a", project: "DTF", subdomain: null }); // null из списка — не теряется
    expect(r.items[1]).toMatchObject({ id: "b", project: "Chat", subdomain: "Интимное здоровье" });
  });

  it("частичный переход: список отдал только project → дочитываются только те карточки, где нет subdomain", async () => {
    const calls = mockFetch((url) =>
      url === `${BASE}?page=1&pageSize=50`
        ? json(200, { items: [{ ...DETAIL, id: "a", project: "DTF", subdomain: "Chat" }, { ...DETAIL, id: "b", project: "Chat" }], total: 2, page: 1, pageSize: 50 })
        : json(200, { ...DETAIL, project: "Chat", subdomain: "Метрики" })
    );
    const r = await listCanvases({ page: 1, pageSize: 50 });
    expect(r.detailFetches).toBe(1); // только «b»
    expect(calls.map((c) => c.url.replace(BASE, ""))).toEqual(["?page=1&pageSize=50", "/b"]);
    expect(r.items[0].subdomain).toBe("Chat"); // из списка, не перезаписан деталями
    expect(r.items[1].subdomain).toBe("Метрики");
  });

  it("проект из sourceFields.project миграции (до 6-го SHA) — читается, когда канонического поля нет", async () => {
    const { project, subdomain, ...bare } = DETAIL;
    mockFetch((url) =>
      url === `${BASE}?page=1&pageSize=50`
        ? json(200, { items: [{ ...bare, id: "a" }], total: 1, page: 1, pageSize: 50 })
        : json(200, { ...bare, sourceFields: { project: "DTF", sourceText: "x" } })
    );
    const r = await listCanvases({ page: 1, pageSize: 50 });
    expect(r.items[0].project).toBe("DTF");
    expect(r.items[0].subdomain).toBeUndefined(); // не выдумываем
  });

  it("пустой реестр стенда → total 0 / items [] — отображается как «пусто», не как ошибка", async () => {
    mockFetch(() => json(200, { items: [], total: 0, page: 1, pageSize: 50 }));
    const r = await listCanvases({});
    expect(r.total).toBe(0);
    expect(r.items).toEqual([]);
  });

  it("401 без доступа — ошибка с кодом 401 (не пустой список)", async () => {
    mockFetch(() => json(401, { message: "Unauthorized" }));
    await expect(listCanvases({})).rejects.toMatchObject({ status: 401 });
  });

  it("403 — ошибка с кодом 403", async () => {
    mockFetch(() => json(403, { title: "Forbidden" }));
    await expect(listCanvases({})).rejects.toMatchObject({ status: 403 });
  });

  it("5xx шлюза — ошибка с кодом 502, сообщение сервера сохранено", async () => {
    mockFetch(() => json(502, { title: "Bad Gateway" }));
    await expect(listCanvases({})).rejects.toMatchObject({ status: 502, message: "Bad Gateway" });
  });

  it("сеть недоступна — ошибка status 0, не зависание", async () => {
    mockFetch(() => { throw new TypeError("Failed to fetch"); });
    await expect(listCanvases({})).rejects.toMatchObject({ status: 0 });
  });
});

describe("FE-007: документ по GET /{id} и маппинг CanvasDetailResponse (3-command-api §4)", () => {
  beforeEach(() => installStorage({ [SETTINGS_KEYS.baseUrl]: BASE, [SETTINGS_KEYS.apiKey]: KEY }));

  it("Выбрать в live-режиме загружает GET {base}/{id} и заполняет вкладку 1 по контракту", async () => {
    const calls = mockFetch(() => json(200, DETAIL));
    const s = makeState();
    const before = startCalls();
    const ok = await createRegistryController(s).selectItem({ id: DETAIL.id, designId: DETAIL.designId, name: DETAIL.name, status: "Draft", version: 1 });
    expect(ok).toBe(true);
    // FE-002 этап 2: в live после GET {base}/{id} подтягивается ADC-документ дизайна (GET by-design) — два вызова.
    // Мок отвечает на оба одним DETAIL (не массив) → ADC-ветка безопасно падает в initAgg, BCC остаётся корректным.
    // FE-002/003/004/005: после GET {base}/{id} подтягиваются ADC, MV, Command и Query документы дизайна — 5 вызовов.
    expect(calls.length).toBe(5);
    expect(calls[0].url).toBe(`${BASE}/${DETAIL.id}`);
    expect(calls[0].opts.method).toBe("GET");
    expect(calls[1].url).toContain("/aggregate-designs/by-design/");
    expect(calls[2].url).toContain("/materialized-views/by-design/");
    expect(calls[3].url).toContain("/command-apis/by-design/");
    expect(calls[4].url).toContain("/query-apis/by-design/");
    expect(s.tab).toBe("bc");
    expect(startCalls()).toBe(before); // Выбрать не вызывает Start
    // демо других вкладок НЕ подставляется: ADC этого дизайна пуст (by-design → не массив) → один сброс в initAgg.
    // Именно сброс, а не подстановка демо-документа: makeState считает вызовы setAgg, содержимое не хранит.
    expect(s.loaded.agg).toBe(1);
    expect(s.loaded.mv).toBe(1);
    expect(s.loaded.cmd).toBe(1);
    expect(s.loaded.query).toBe(1);
    // roundtrip полей
    expect(s.bc.name).toBe("Billing");
    expect(s.bc.inbound[0]).toMatchObject({ who: "UI", what: "IssueInvoice", format: "HTTP POST" });
    expect(s.bc.outbound[0]).toMatchObject({ whom: "Notification", what: "InvoiceIssued", format: "Event Bus" });
    expect(s.bc.language[0]).toMatchObject({ term: "Invoice", definition: "Счёт" });
    expect(s.bc.decisions[0].text).toBe("Только один активный счёт");
    expect(s.bc.assumptions[0].text).toBe("Валюта одна");
    expect(s.bc.dependencies[0]).toMatchObject({ context: "Notification", type: "ClientSuppliers" });
  });

  it("status и version — как есть из detail (version для записи берётся из detail, не из списка)", async () => {
    mockFetch(() => json(200, DETAIL));
    const s = makeState();
    await createRegistryController(s).selectItem({ id: DETAIL.id, designId: DETAIL.designId, name: DETAIL.name, status: "Draft", version: 1 });
    expect(s.bc._apiVersion).toBe(7);
    expect(s.bc._apiStatus).toBe("Draft");
    expect(s.bc._designId).toBe(DETAIL.designId);
  });

  it("маппинг enums по таблице §4; неизвестное значение не подменяется default", () => {
    const bc = detailToBcState({ ...DETAIL, classification: "Weird", role: "Unknown", relationships: [{ targetContext: "X", pattern: "Nope" }] });
    expect(bc.classification).toBe("Weird");
    expect(bc.role).toBe("Unknown");
    expect(bc.dependencies[0].type).toBe("Nope");
  });

  it("404 на документ — вкладка не открывается, ошибка показана пользователю", async () => {
    mockFetch(() => json(404, { title: "Not Found" }));
    const s = makeState();
    const ok = await createRegistryController(s).selectItem({ id: "22222222-2222-4222-8222-222222222222", designId: "22222222-2222-4222-8222-222222222222", name: "Ghost", status: "Draft", version: 1 });
    expect(ok).toBe(false);
    expect(s.tab).toBe("ctx");
    expect(s.bc).toBeNull();
    expect(s.loaded.toasts[0]).toMatch(/404/);
  });

  it("getCanvas кодирует id в путь", async () => {
    const calls = mockFetch(() => json(200, DETAIL));
    await getCanvas("a/b c");
    expect(calls[0].url).toBe(`${BASE}/a%2Fb%20c`);
  });

  it("Создать в live-режиме только готовит новый designId — Start остаётся в FE-001", () => {
    mockFetch(() => json(200, DETAIL));
    const s = makeState();
    const before = startCalls();
    createRegistryController(s).create();
    expect(startCalls()).toBe(before);
    expect(s.tab).toBe("bc");
  });

  it("регистрация Start (FE-001) увеличивает счётчик — проверка работоспособности инварианта", () => {
    const before = startCalls();
    registerStart();
    expect(startCalls()).toBe(before + 1);
  });
});
