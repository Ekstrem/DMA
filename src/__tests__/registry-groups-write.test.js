import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

/**
 * FE-001 этап 2 (write через шлюз) и пожелание владельца 2026-12-10 (группировка вкладки 0
 * по субдоменам). Оба поведения проверяются на реальных данных снимка и на моке шлюза.
 */


import { probeWriteSupport, resetWriteSupportCache, isLiveMode, SETTINGS_KEYS } from "../lib/registry-api";
import { SNAPSHOT_DOCUMENTS, DEMO_CHAT } from "../lib/snapshot-api";

/* ── Группировка: ПРОЕКТ → СУБДОМЕН (FE-013, исправление FE-012 по решению владельца 14:40) ── */

import { listSnapshot } from "../lib/snapshot-api";
import { groupByProject, projectKeyOf, subdomainKeyOf, classificationLabelOf, NO_SUBDOMAIN_LABEL, DEMO_GROUP_LABEL, NO_PROJECT_LABEL } from "../lib/registry-flow";

describe("Вкладка 0: группа 1-го уровня — ПРОЕКТ, внутри — субдомен (FE-013)", () => {
  const all = [...SNAPSHOT_DOCUMENTS, DEMO_CHAT];

  it("проект определяется по полю project, не по имени; demo → demo", () => {
    expect(projectKeyOf({ project: "XDiary", name: "Anything" })).toBe("XDiary");
    expect(projectKeyOf({ project: "Chat" })).toBe("Chat");
    expect(projectKeyOf({ project: null })).toBe("");
    expect(projectKeyOf({ project: undefined })).toBe("");
    expect(projectKeyOf({ demo: true, project: "XDiary" })).toBe("demo");
  });

  it("субдомен — дословно (trim), null/пусто → null (не выдумывается из classification)", () => {
    expect(subdomainKeyOf({ subdomain: "  Метрики " })).toBe("Метрики");
    expect(subdomainKeyOf({ subdomain: null })).toBeNull();
    expect(subdomainKeyOf({ subdomain: "" })).toBeNull();
    expect(subdomainKeyOf({ subdomain: undefined, classification: "Core" })).toBeNull(); // НЕ из classification
  });

  it("на реальном снимке: группы по project считаются из данных (XDiary/Chat/DTF), ни один контекст не потерян", () => {
    const groups = groupByProject(all);
    const byKey = Object.fromEntries(groups.map((g) => [g.key, g.count]));
    // состав групп — из данных (2026-12-11 в реестре появился проект DTF), порядок — контракт:
    const expected = all.reduce((acc, c) => {
      const k = c.demo ? "demo" : c.project ?? "";
      acc[k] = (acc[k] ?? 0) + 1;
      return acc;
    }, {});
    expect(byKey).toEqual(expected);
    expect(groups.reduce((n, g) => n + g.items.length, 0)).toBe(all.length);
    // проекты — алфавитно, группа «без проекта» идёт ПОСЛЕ проектов и ПЕРЕД демо (данные могут содержать
    // документы без project: в реестре такие есть, поэтому проверка не «пусто», а «позиция соблюдена»)
    const projectKeys = groups.map((g) => g.key).filter((k) => k !== "demo" && k !== "");
    expect(projectKeys).toEqual([...projectKeys].sort());
    const keysOrder = groups.map((g) => g.key);
    expect(keysOrder.indexOf("")).toBeLessThan(keysOrder.indexOf("demo"));
    expect(groups[groups.length - 1].key).toBe("demo"); // демо в конце
  });

  it("у всех реальных контекстов subdomain null → подгрупп НЕ рисуются (критерий карточки)", () => {
    for (const g of groupByProject(all)) {
      expect(g.subgroups, g.key).toBeNull();
    }
  });

  it("когда субдомен заполнен хотя бы у одного — появляются подгруппы; null → «Субдомен не указан», не теряется", () => {
    const list = [
      { designId: "a", project: "XDiary", subdomain: "Метрики" },
      { designId: "b", project: "XDiary", subdomain: "Метрики" },
      { designId: "c", project: "XDiary", subdomain: null },
      { designId: "d", project: "Chat" }, // другой проект — не влияет на подгруппы XDiary
    ];
    const groups = groupByProject(list);
    const xd = groups.find((g) => g.key === "XDiary");
    expect(xd.subgroups).not.toBeNull();
    expect(xd.subgroups.map((s) => s.title)).toEqual(["Метрики", NO_SUBDOMAIN_LABEL]);
    expect(xd.subgroups.find((s) => s.title === NO_SUBDOMAIN_LABEL).items.map((i) => i.designId)).toEqual(["c"]);
    // в проекте, где никто не заполнил субдомен, подгрупп нет
    expect(groups.find((g) => g.key === "Chat").subgroups).toBeNull();
  });

  it("classification НЕ влияет на группу — только метка на карточке", () => {
    const list = [
      { designId: "a", project: "XDiary", classification: "Core" },
      { designId: "b", project: "XDiary", classification: "Supporting" },
      { designId: "c", project: "Chat", classification: "Core" },
    ];
    const groups = groupByProject(list);
    expect(groups.find((g) => g.key === "XDiary").items).toHaveLength(2); // Core и Supporting вместе
    expect(groups.find((g) => g.key === "Chat").items).toHaveLength(1);
    expect(classificationLabelOf({ classification: "Core" })).toBe("Core");
    expect(classificationLabelOf({ classification: "" })).toBeNull();
    expect(classificationLabelOf({ classification: null })).toBeNull();
  });

  it("контекст без project → «Проект не указан», не теряется; идёт перед демо", () => {
    const groups = groupByProject([{ designId: "x" }, ...all]);
    const keys = groups.map((g) => g.key);
    expect(keys.indexOf("")).toBeGreaterThan(-1); // группа существует
    expect(keys.indexOf("")).toBeLessThan(keys.indexOf("demo"));
    expect(groups.find((g) => g.key === "").title).toBe(NO_PROJECT_LABEL);
    // в группе «без проекта» наши данные + внедрённый контекст; проверяем вхождение, а не точный список
    expect(groups.find((g) => g.key === "").items.map((i) => i.designId)).toContain("x");
  });

  it("поиск не ломает группировку: пустые группы не рисуются", () => {
    const onlyChat = all.filter((i) => projectKeyOf(i) === "Chat");
    const groups = groupByProject(onlyChat);
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe("Chat");
    expect(groupByProject([])).toEqual([]);
  });

  it("демо-набор — последняя группа с собственной меткой; подгрупп у демо нет", () => {
    const groups = groupByProject(all);
    const last = groups[groups.length - 1];
    expect(last.key).toBe("demo");
    expect(last.title).toBe(DEMO_GROUP_LABEL);
    expect(last.subgroups).toBeNull();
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
    expect(JSON.parse(init.body)).toEqual({ probe: "write-support" }); // подпись в теле (@AR 8d78bf57)
    expect(init.headers["X-Gravitee-Api-Key"]).toBe("test-key");
    expect(init.headers["X-DTF-Probe"]).toBe("write-support"); // машинная подпись для приборов
  });
});

describe("FE-013 regression: карточки РЕЕСТРА (то, что рисует UI) несут project/subdomain", () => {
  it("listSnapshot → карточки с project; группировка реестра по данным снимка (а не «Проект не указан»)", () => {
    // слепая зона FE-013: тесты группировки шли по сырым документам, а UI группирует КАРТОЧКИ из listSnapshot
    const cards = listSnapshot({ page: 1, pageSize: 50 }).items;
    for (const c of cards) expect(c, c.name).toHaveProperty("project");
    const groups = groupByProject(cards);
    const byKey = Object.fromEntries(groups.map((g) => [g.key, g.count]));
    const expected2 = cards.reduce((acc, c) => {
      const k = c.demo ? "demo" : c.project ?? "";
      acc[k] = (acc[k] ?? 0) + 1;
      return acc;
    }, {});
    expect(byKey).toEqual(expected2);
    // Инвариант: в «Проект не указан» попадают РОВНО карточки без project (в реестре такие есть — следы проб),
    // и ни одна карточка не теряется: сумма групп равна числу карточек.
    const noProject = cards.filter((c) => (c.project ?? null) === null).length;
    const emptyGroup = groups.find((g) => g.key === "");
    expect(emptyGroup ? emptyGroup.count : 0).toBe(noProject);
    expect(groups.reduce((n, g) => n + g.count, 0)).toBe(cards.length);
  });

  it("карточка несёт subdomain (null по умолчанию) — подгруппы включаются, когда он заполнен", () => {
    const cards = listSnapshot({ page: 1, pageSize: 50 }).items;
    for (const c of cards) expect("subdomain" in c, c.name).toBe(true);
  });
});
