import { describe, it, expect } from "vitest";
import { groupByProject, formatGroupCount } from "../lib/registry-flow.js";

/**
 * 2026-12-13, @LM 4d7483ec / @DO 4d7483ec: на витрине группы считали ВСЕ документы, включая Deprecated
 * (каждый revise/deprecate/прогон прибора создаёт версию), поэтому «Chat 21» читалось как «21 контекст»
 * при 5 реальных активных. Класс «total ≠ контексты» (§9b) прямо на экране.
 * Правка: подпись группы показывает и всего, и активных; то же для подгрупп и общего счётчика.
 *
 * ВАЖНО: активный = status !== "Deprecated" — это единственная семантика, которую знает клиент;
 * агрегаты реестра не досчитываются, чтобы не выдумывать данные.
 */
const mk = (project, status, i) => ({ id: `id-${project}-${status}-${i}`, designId: `d-${project}-${status}-${i}`, name: `${project} ${status} ${i}`, project, subdomain: null, status, version: 1, updatedAt: "x" });

const items = [
  ...Array.from({ length: 5 }, (_, i) => mk("Chat", "Published", i)),
  ...Array.from({ length: 16 }, (_, i) => mk("Chat", "Deprecated", i)),
  ...Array.from({ length: 5 }, (_, i) => mk("DTF", "Draft", i)),
  ...Array.from({ length: 11 }, (_, i) => mk("XDiary", "Published", i)),
];

describe("Счётчики групп: всего и активных (класс «total ≠ контексты»)", () => {
  it("группа считает всего и активных отдельно: Chat 21 = 5 активных + 16 Deprecated", () => {
    const chat = groupByProject(items).find((g) => g.title === "Chat");
    expect(chat.count).toBe(21);
    expect(chat.active).toBe(5);
  });

  it("группа без Deprecated: всего = активных (DTF 5/5, XDiary 11/11)", () => {
    const g = groupByProject(items);
    expect(g.find((x) => x.title === "DTF")).toMatchObject({ count: 5, active: 5 });
    expect(g.find((x) => x.title === "XDiary")).toMatchObject({ count: 11, active: 11 });
  });

  it("подгруппы тоже несут оба счётчика (проект с субдоменами)", () => {
    const withSub = [
      { ...mk("Shop", "Published", 1), subdomain: "billing" },
      { ...mk("Shop", "Deprecated", 2), subdomain: "billing" },
      { ...mk("Shop", "Published", 3), subdomain: "catalog" },
    ];
    const g = groupByProject(withSub)[0];
    const billing = g.subgroups.find((s) => s.title === "billing");
    expect(billing).toMatchObject({ count: 2, active: 1 });
    const catalog = g.subgroups.find((s) => s.title === "catalog");
    expect(catalog).toMatchObject({ count: 1, active: 1 });
  });

  it("НЕГАТИВНЫЙ КОНТРОЛЬ: пустой список не выдумывает групп и счётчиков", () => {
    expect(groupByProject([])).toEqual([]);
  });

  it("статус сравнивается по канону: строчное 'deprecated' тоже не активно", () => {
    const g = groupByProject([mk("X", "Published", 1), mk("X", "Deprecated", 2)]).find((x) => x.title === "X");
    expect(g).toMatchObject({ count: 2, active: 1 });
  });
});

describe("Подпись счётчика (критерий @AR: не шуметь у полностью активных групп)", () => {
  it("есть Deprecated → «N (активных M)»", () => {
    expect(formatGroupCount(21, 5)).toBe("21 (активных 5)");
    expect(formatGroupCount(5, 0)).toBe("5 (активных 0)");
  });
  it("полностью активная группа → просто «N», без скобок", () => {
    expect(formatGroupCount(14, 14)).toBe("14");
    expect(formatGroupCount(11, 11)).toBe("11");
  });
  it("НЕГАТИВНЫЙ КОНТРОЛЬ @AR: добавили Deprecated → M уменьшился, N нет", () => {
    expect(formatGroupCount(14, 14)).toBe("14");
    expect(formatGroupCount(15, 14)).toBe("15 (активных 14)");
  });
  it("счётчики берутся из ОДНОГО списка: N — длина группы, M — активные в ней же", () => {
    const g = groupByProject(items).find((x) => x.title === "Chat");
    expect(formatGroupCount(g.count, g.active)).toBe("21 (активных 5)");
    expect(g.items.length).toBe(g.count); // N из того же массива, что и M
  });
});

describe("Финальный формат (@DO 2c47ab08): «активных M: продуктов P + фикстур K»", () => {
  it("есть фикстуры → оба слагаемых явные", () => {
    expect(formatGroupCount(162, 18, 4)).toBe("162 (активных 18: 14 продуктов + 4 фикстуры)");
    expect(formatGroupCount(104, 53, 1)).toBe("104 (активных 53: 52 продукта + 1 фикстура)");
  });
  it("фикстур нет, но есть Deprecated → прежний формат", () => {
    expect(formatGroupCount(21, 5, 0)).toBe("21 (активных 5)");
  });
  it("полностью активная группа без фикстур → просто «N»", () => {
    expect(formatGroupCount(14, 14, 0)).toBe("14");
  });
  it("группа считает фикстуры из ОДНОГО списка: помеченные probe.reuse=true и активные", () => {
    const withFixture = [...items, { ...mk("Chat", "Published", 99), _sourceFields: { "probe.reuse": true } }, { ...mk("Chat", "Deprecated", 98), _sourceFields: { "probe.reuse": true } }];
    const chat = groupByProject(withFixture).find((g) => g.title === "Chat");
    expect(chat).toMatchObject({ count: 23, active: 6, fixtures: 1 });
    expect(formatGroupCount(chat.count, chat.active, chat.fixtures)).toBe("23 (активных 6: 5 продуктов + 1 фикстура)");
  });
});
describe("Склонение числительных в подписи (@LM f915f351: формат утверждён дословно)", () => {
  it("1 → «1 фикстура», 3 → «3 фикстуры», 5 → «5 фикстур», 11 → «11 фикстур», 21 → «21 фикстура»", () => {
    expect(formatGroupCount(10, 2, 1)).toBe("10 (активных 2: 1 продукт + 1 фикстура)");
    expect(formatGroupCount(10, 5, 3)).toBe("10 (активных 5: 2 продукта + 3 фикстуры)");
    expect(formatGroupCount(20, 16, 11)).toBe("20 (активных 16: 5 продуктов + 11 фикстур)");
    expect(formatGroupCount(30, 23, 21)).toBe("30 (активных 23: 2 продукта + 21 фикстура)");
  });
});