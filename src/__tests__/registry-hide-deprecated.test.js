/**
 * Список по умолчанию — ТОЛЬКО активные; Deprecated в свёрнутой «Истории проб» (DoR §9.1, @LM d692c510).
 *
 * Факт владельца: на скрине в списке «мусор» — 60 строк Deprecated с именами «FE021 noop-probe»,
 * «FE-001 stage2 probe (corr)», «Probe …» @AR. Зачистки нет (Deprecated терминален, DELETE-маршрута нет),
 * поэтому единственный корректный путь — не показывать их в основном списке, а складывать в отдельную
 * свёрнутую секцию с подписью «это не контексты».
 *
 * Мутации (каждая обязана красить тест):
 *  - вернуть Deprecated в основной список;
 *  - сделать секцию раскрытой по умолчанию;
 *  - убрать подпись о том, что это следы проб.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../canvases/ContextRegistry.jsx", import.meta.url), "utf8");

describe("Visor: история проб отделена от контекстов", () => {
  it("основной список строится из активных элементов, а не из всех", () => {
    expect(SRC).toMatch(/const\s+activeItems\s*=\s*items\.filter\(\(it\)\s*=>\s*String\(it\?\.status[^)]*\)\s*!==\s*"Deprecated"\)/);
    expect(SRC).toMatch(/const\s+groups\s*=\s*groupByProject\(activeItems\)/);
  });

  it("Deprecated попадают в отдельную секцию с числом и подписью", () => {
    const decl = SRC.slice(SRC.indexOf("const deprecatedItems"), SRC.indexOf("const groups"));
    expect(decl).toMatch(/items\.filter/);
    expect(decl).toMatch(/===\s*"Deprecated"/);
    expect(SRC).toMatch(/data-registry-history-count/);
    expect(SRC).toMatch(/История проб/);
    expect(SRC).toMatch(/это не контексты/);
  });

  it("МУТАЦИЯ: секция свёрнута по умолчанию (historyOpen стартует false)", () => {
    expect(SRC).toMatch(/const\s+\[historyOpen,\s*setHistoryOpen\]\s*=\s*useState\(false\)/);
    expect(SRC).not.toMatch(/const\s+\[historyOpen,\s*setHistoryOpen\]\s*=\s*useState\(true\)/);
  });

  it("МУТАЦИЯ: Deprecated не рендерятся в основном проходе по группам", () => {
    // в основном цикле групп не должно быть фильтра по "Deprecated" и не должно быть allItems
    // строки истории рисуются только внутри блока historyOpen (после его объявления в разметке)
    const historyIdx = SRC.indexOf("historyOpen && (");
    const renderIdx = SRC.indexOf("deprecatedItems.map");
    expect(historyIdx).toBeGreaterThan(-1);
    expect(renderIdx).toBeGreaterThan(historyIdx); // рендер идёт ПОСЛЕ условия раскрытия
    const mainTable = SRC.slice(SRC.indexOf("groups.map"), SRC.indexOf("data-registry-history-toggle"));
    expect(mainTable).not.toMatch(/deprecatedItems\.map/);
  });
});
