/**
 * Агрегаты в UI группируются ПО ПРОЕКТАМ (@LM fb24d3e2, @AR 3db00ff2).
 *
 * Факт владельца: «не видел агрегатов DTF». Причина — устаревший снимок (14 документов 10.12 без project),
 * но и клиент обязан показывать группы проектов, а не только агрегаты выбранного контекста: иначе DTF-агрегаты
 * остаются невидимыми, пока не совпадёт имя контекста.
 *
 * Мутации: убрать optgroup → тест краснеет; потерять группу «Проект не указан» → краснеет.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { snapshotAggregatesByProject, allSnapshotAggregates } from "../lib/agg-from-snapshot.js";

const APP = readFileSync(new URL("../App.jsx", import.meta.url), "utf8");

describe("Агрегаты: группировка по проектам", () => {
  it("селектор рисует optgroup с названием проекта и числом агрегатов", () => {
    expect(APP).toMatch(/snapshotAggregatesByProject\(\)\.map/);
    expect(APP).toMatch(/<optgroup key=\{g\.key \|\| "__none"\} label=\{`\$\{g\.title\} \(\$\{g\.items\.length\}\)`\}>/);
  });

  it("МУТАЦИЯ: без группировки остался бы плоский список — тест ловит", () => {
    expect(APP).not.toMatch(/aggOptions\.map\(\(o\) => \(\s*<option/);
  });

  it("группировка строится из снимка и не теряет записи без проекта", () => {
    const groups = snapshotAggregatesByProject();
    const total = groups.reduce((n, g) => n + g.items.length, 0);
    expect(total).toBe(allSnapshotAggregates().length);
    // «Проект не указан» — честная группа, а не выброшенные записи
    const noProject = groups.find((g) => g.key === "");
    if (noProject) expect(noProject.title).toBe("Проект не указан");
  });

  it("группа проекта называет себя проектом, а не «не указан», когда project есть", () => {
    const groups = snapshotAggregatesByProject();
    for (const g of groups) {
      if (g.key) expect(g.title).toBe(g.key);
    }
  });
});
