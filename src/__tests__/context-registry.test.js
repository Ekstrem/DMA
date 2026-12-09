import { describe, it, expect } from "vitest";

/**
 * Вкладка 0 — поток «выбрать существующий или создать новый».
 * Контракт: docs/arch/design/bounded-context-canvas/4-query-api.md §2, §6 (проверки 2, 3, 7).
 *
 * Тестируется контроллер реестра (чистые функции, без DOM): он же используется компонентом,
 * поэтому named tests проверяют ровно те правила, которые требует контракт.
 */

import { createRegistryController, startCalls } from "../lib/registry-flow";
import { listCanvases, mockDocument } from "../lib/registry-api";

function makeState() {
  return {
    designId: null,
    tab: "ctx",
    bc: { _id: "bc" },
    calls: { select: 0, create: 0 },
    setDesignId(v) {
      this.designId = v;
    },
    setTab(v) {
      this.tab = v;
    },
    setBc(v) {
      this.bc = v;
    },
    setAgg(v) {},
    setCmd(v) {},
    setMv(v) {},
    setQuery(v) {},
    showToast() {},
  };
}

describe("вкладка 0 — реестр контекстов", () => {
  it("вкладка 0 открывается первой", async () => {
    const { INITIAL_TAB } = await import("../lib/registry-flow");
    expect(INITIAL_TAB).toBe("ctx");
  });

  it("Выбрать ставит designId из карточки и НЕ вызывает Start (4-query-api §6.2)", async () => {
    const { items } = await listCanvases({ q: "Support" });
    const s = makeState();
    const before = startCalls();
    createRegistryController(s).selectItem(items[0]);
    expect(s.designId).toBe(items[0].designId);
    expect(s.tab).toBe("bc");
    expect(startCalls()).toBe(before); // выбор — не команда
    expect(s.bc.name).toBe("Support");
  });

  it("Выбрать Chat загружает демо-документ и все 5 канвасов", async () => {
    const { items } = await listCanvases({ q: "Chat" });
    const s = makeState();
    const loaded = [];
    s.setAgg = (v) => loaded.push("agg:" + v.name);
    s.setCmd = (v) => loaded.push("cmd:" + v.name);
    s.setMv = (v) => loaded.push("mv:" + v.contextName);
    s.setQuery = (v) => loaded.push("query:" + v.contextName);
    createRegistryController(s).selectItem(items[0]);
    expect(s.designId).toBe("7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20");
    expect(s.bc.inbound.length).toBeGreaterThan(0);
    expect(loaded.length).toBe(4);
  });

  it("Создать даёт новый designId (UUID v4), чистый канвас и открывает вкладку 1 (§6.3)", () => {
    const s = makeState();
    const before = startCalls();
    createRegistryController(s).create();
    expect(s.designId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(s.tab).toBe("bc");
    expect(s.bc.name).toBe("");
    expect(startCalls()).toBe(before); // UI-действие, Start вызовется при первом Save (FE-001)
  });

  it("два «Создать» дают разные designId", () => {
    const a = makeState();
    const b = makeState();
    createRegistryController(a).create();
    createRegistryController(b).create();
    expect(a.designId).not.toBe(b.designId);
  });

  it("на вкладке 0 нет экспорта (EXPORT_MAP не содержит ctx)", async () => {
    const { EXPORT_TARGET } = await import("../lib/registry-flow");
    expect(EXPORT_TARGET("ctx")).toBeNull();
    expect(EXPORT_TARGET("bc")).toBe("bc");
  });

  it("канонический порядок вкладок: 4 = Query API, 5 = MV", async () => {
    const { TAB_ORDER } = await import("../lib/registry-flow");
    expect(TAB_ORDER[3]).toBe("cmd");
    expect(TAB_ORDER[4]).toBe("query");
    expect(TAB_ORDER[5]).toBe("mv");
  });
});

describe("источник реестра — форма контракта CanvasListResponse (4-query-api §3)", () => {
  it("возвращает items/total/page/pageSize; total — полный после фильтра, не размер страницы", async () => {
    const r = await listCanvases({ q: "", page: 1, pageSize: 1 });
    expect(r.items.length).toBe(1);
    expect(r.total).toBe(2);
    expect(r.page).toBe(1);
    expect(r.pageSize).toBe(1);
  });

  it("фильтр q работает по имени на стороне источника, не компонента", async () => {
    const r = await listCanvases({ q: "Sup" });
    expect(r.total).toBe(1);
    expect(r.items[0].name).toBe("Support");
  });

  it("фильтр status", async () => {
    expect((await listCanvases({ status: "Published" })).total).toBe(1);
    expect((await listCanvases({ status: "Draft" })).total).toBe(1);
  });

  it("пустой результат — total 0 и пустые items, не ошибка", async () => {
    const r = await listCanvases({ q: "несуществующий" });
    expect(r.total).toBe(0);
    expect(r.items).toEqual([]);
  });

  it("каждая карточка содержит обязательные поля CanvasListItem", async () => {
    const { items } = await listCanvases({});
    for (const i of items) {
      for (const k of ["id", "designId", "name", "status", "version", "updatedAt"]) {
        expect(i[k], `${i.name}.${k}`).toBeDefined();
      }
      expect(i.id).toBe(i.designId); // id = designId (§3)
    }
  });

  it("mockDocument отдаёт документ только для демо-дизайна Chat", async () => {
    const { items } = await listCanvases({});
    expect(mockDocument(items.find((i) => i.name === "Chat"))).toBeDefined();
    expect(mockDocument(items.find((i) => i.name === "Support"))).toBeUndefined();
  });
});
