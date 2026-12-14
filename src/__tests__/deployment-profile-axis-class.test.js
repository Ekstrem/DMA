/**
 * Профиль — КАНОН, а не аннотация (решение @AR по AR-004, `0-deployment-profile-contract.md`, Loop 4842873).
 *
 * Это решение меняет поведение приборов: правка `profile`/`language`/`eventStore`/`readStore`/`broker`
 * обязана поднять `modelEdition` (MINOR) и `revision`. Если прибор считает её аннотацией, он даёт
 * ЛОЖНЫЙ ЗЕЛЁНЫЙ — ровно тот класс ошибки, который мы уже ловили на Command (`uriName` vs `sourceFields`).
 *
 * Здесь фиксируется классификация и то, что UI/приборы её знают. Проверка живого сервиса появится,
 * когда @MRD реализует маршруты; до этого тест держит правило, чтобы его нельзя было «забыть».
 *
 * Мутации: перевести profile в аннотации → красный; убрать поле из канонического набора → красный.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  CANONICAL_PROFILE_FIELDS,
  ANNOTATION_FIELDS,
  isCanonicalField,
} from "../lib/deployment-profile.js";

const SRC = readFileSync(new URL("../lib/deployment-profile.js", import.meta.url), "utf8");
const DOC = readFileSync(new URL("../../docs/6-deployment-profile-canvas.md", import.meta.url), "utf8");

describe("Профиль развёртывания: класс правки по ADR-005", () => {
  it("все поля профиля — канонические (MINOR + revision)", () => {
    expect(CANONICAL_PROFILE_FIELDS).toEqual(["profile", "language", "eventStore", "readStore", "broker"]);
    for (const f of CANONICAL_PROFILE_FIELDS) expect(isCanonicalField(f), f).toBe(true);
  });

  it("МУТАЦИЯ: аннотации — только sourceFields и verification", () => {
    expect(ANNOTATION_FIELDS).toEqual(["sourceFields", "verification"]);
    for (const f of CANONICAL_PROFILE_FIELDS) expect(ANNOTATION_FIELDS).not.toContain(f);
  });

  it("в коде зафиксировано решение @AR со ссылкой на артефакт", () => {
    expect(SRC).toMatch(/MINOR \+ revision/);
    expect(SRC).toMatch(/0-deployment-profile-contract\.md/);
  });

  it("описание вкладки (docs) фиксирует этот же класс правки", () => {
    expect(DOC).toMatch(/MINOR/);
    expect(DOC).toMatch(/revision/);
    expect(DOC).toMatch(/аннотаци/i);
  });
});
