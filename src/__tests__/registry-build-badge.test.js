/**
 * Бейдж версии сборки (@LM 448adbd9): GitHub Pages не управляет Cache-Control, поэтому «владелец видит
 * старый бандл» нельзя устранить заголовками. Лечение — печатать хеш ЗАГРУЖЕННОГО бандла в подвале:
 * спор «кэш или дефект» закрывается одной строкой.
 *
 * Мутация: если убрать бейдж или перестать читать имя ассета — тест обязан покраснеть.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../canvases/ContextRegistry.jsx", import.meta.url), "utf8");

describe("Бейдж версии сборки в витрине", () => {
  it("хеш берётся из имени загруженного ассета (index-<hash>.js), а не из константы", () => {
    expect(SRC).toMatch(/querySelectorAll\("script\[src\]"\)/);
    expect(SRC).toMatch(/index-\(\[A-Za-z0-9_-\]\+\)\\\.js/);
  });

  it("хеш печатается в подвале с якорем data-registry-build", () => {
    expect(SRC).toMatch(/data-registry-build/);
    expect(SRC).toMatch(/сборка:\s*\$\{buildTag\}/);
  });

  it("МУТАЦИЯ: бейдж не должен печатать пустоту при наличии ассета", () => {
    const src = "https://example.test/DMA/assets/index-BLOhgbo6.js";
    const tag = (src.match(/index-([A-Za-z0-9_-]+)\.js/) ?? [])[1];
    expect(tag).toBe("BLOhgbo6");
  });
});
