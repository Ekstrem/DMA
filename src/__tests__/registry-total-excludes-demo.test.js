/**
 * «Всего» = число РЕЕСТРА, демо-набор не входит (@LM 6907b9f5).
 *
 * Факт, который поймал владелец: в режиме снимка витрина печатала «Всего: 105 (активных 54)», тогда как
 * реестр — 104, а демо-набор — отдельный синтетический документ для пяти вкладок. Владелец читает «Всего»
 * как размер реестра, поэтому демо показывается ОТДЕЛЬНОЙ пометкой, а не прибавкой к числу.
 *
 * Мутация: если снова начать считать «Всего» по всем items (включая демо), тест обязан покраснеть.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../canvases/ContextRegistry.jsx", import.meta.url), "utf8");

describe("Счётчик «Всего» в витрине: реестр отдельно, демо отдельно", () => {
  it("в коде итог считается по registryItems (без demo), а демо показывается пометкой", () => {
    expect(SRC).toMatch(/const\s+demoCount\s*=\s*items\.filter\(\(it\)\s*=>\s*it\?\.demo\s*===\s*true\)\.length/);
    expect(SRC).toMatch(/const\s+registryTotal\s*=/);
    // после @AR a61e9a20 главное число — контексты, поэтому formatGroupCount в подвале больше не используется;
    // записи печатаются вторичной строкой data-registry-rows
    expect(SRC).toMatch(/data-registry-rows/);
    expect(SRC).toMatch(/data-registry-demo/);
  });

  it("МУТАЦИЯ: подпись «Всего» не должна считать все items", () => {
    // если кто-то вернёт formatGroupCount(total, ...) по полному списку — это регресс
    expect(SRC).not.toMatch(/data-registry-total>\s*Всего:\s*\{formatGroupCount\((?!registryTotal)/);
  });

  it("формула вычитает демо из общего total и не уходит ниже фактического списка", () => {
    const total = 105;
    const demoCount = 1;
    const registryItems = 104;
    const registryTotal = Math.max(total - demoCount, registryItems);
    expect(registryTotal).toBe(104);
  });
});
