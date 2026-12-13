/**
 * Главное число витрины — КОНТЕКСТЫ, а не записи (@AR a61e9a20).
 *
 * Причина: `total` реестра считает ЗАПИСИ (designId × apiVersion) и включает Deprecated — каждая проба и
 * депрекация увеличивают его НАВСЕГДА (§9b), а владелец читает «Всего» как число документов. Поэтому главным
 * печатается число активных контекстов, записи — вторичной строкой рядом.
 *
 * Мутация: если вернуть «Всего: <total>» первым числом — тест краснеет.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../canvases/ContextRegistry.jsx", import.meta.url), "utf8");

describe("Витрина: главное число — контексты, записи вторичны", () => {
  it("печатает «Контекстов: N» и отдельно «записей: M»", () => {
    expect(SRC).toMatch(/data-registry-total>\s*Контекстов:\s*\{activeTotal\}/);
    expect(SRC).toMatch(/data-registry-rows>\s*\{`записей: \$\{registryTotal\}/); // подпись может уточняться («включая историю проб»)
  });

  it("МУТАЦИЯ: «Всего: registryTotal» больше не главное число", () => {
    expect(SRC).not.toMatch(/data-registry-total>\s*Всего:/);
    expect(SRC).not.toMatch(/data-registry-total>\s*\{formatGroupCount\(registryTotal/);
  });

  it("фикстуры и демо подписаны отдельно, а не входят в главное число", () => {
    expect(SRC).toMatch(/data-registry-fixtures/);
    expect(SRC).toMatch(/data-registry-demo/);
    // главное число — только активные контексты
    expect(SRC).toMatch(/Контекстов:\s*\{activeTotal\}/);
  });
});
