/**
 * Бейдж источника и времени данных (@LM b04c6e77).
 *
 * Причина: владелец на Pages видит СНИМОК (без ключа), а снимок обновляется деплоем — значит его цифры
 * отстают от реестра, и «не вижу новый контекст» повторяется как класс. Лечение: печатать рядом с хешем
 * сборки источник и время данных — «снимок от <ts>» либо «live, загружено <ts>».
 *
 * Мутация: если убрать источник/время из подвала — тест краснеет.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const SRC = readFileSync(new URL("../canvases/ContextRegistry.jsx", import.meta.url), "utf8");

describe("Бейдж: источник и время данных", () => {
  it("печатает якорь data-registry-source", () => {
    expect(SRC).toMatch(/data-registry-source/);
  });

  it("в режиме снимка показывает «снимок от <ts>» из SNAPSHOT_META", () => {
    expect(SRC).toMatch(/снимок от \$\{String\(SNAPSHOT_META\?\.fetchedAt/);
  });

  it("в live-режиме показывает «live, загружено <ts>»", () => {
    expect(SRC).toMatch(/live, загружено \$\{loadedAt\}/);
  });

  it("МУТАЦИЯ: источник не должен быть статичной строкой без времени", () => {
    expect(SRC).not.toMatch(/data-registry-source>снимок<\/span>/);
    expect(SRC).not.toMatch(/data-registry-source>[^<{]*<\/span>/);
  });
});
