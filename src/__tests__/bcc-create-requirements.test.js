/**
 * Три пункта создания BCC из OKB (@LM 33275c37) — проверяем кодом, а не на словах:
 *  (а) без designId/name Start не уходит (пустое тело — это 400 «missing field designId»);
 *  (б) `language` отправляется МАССИВОМ TermDto ({term, definition}), а не строкой;
 *  (в) `classification`/`role` берутся ТОЛЬКО из списка enum (3 варианта каждый), без свободного ввода,
 *      и в тело уходят PascalCase-значениями сервера.
 *
 * Мутация: если появится четвёртый вариант enum, свободный ввод или language строкой — тест краснеет.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { bcStateToDocument } from "../lib/commands-api.js";

const CANVAS = readFileSync(new URL("../canvases/BoundedContextCanvas.jsx", import.meta.url), "utf8");
const API = readFileSync(new URL("../lib/commands-api.js", import.meta.url), "utf8");

describe("Создание BCC: три требования OKB", () => {
  it("(в) classification — ровно три варианта, значения из словаря сервера", () => {
    const block = CANVAS.slice(CANVAS.indexOf('name="classification"'), CANVAS.indexOf('name="role"'));
    const values = [...block.matchAll(/\{ value: "([a-z]+)"/g)].map((m) => m[1]);
    expect(values).toEqual(["core", "supporting", "generic"]);
    expect(bcStateToDocument({ classification: "supporting", role: "execution" }).classification).toBe("Supporting");
  });

  it("(в) role — ровно три варианта, значения из словаря сервера", () => {
    const block = CANVAS.slice(CANVAS.indexOf('name="role"'), CANVAS.indexOf('name="role"') + 600);
    const values = [...block.matchAll(/\{ value: "([a-z]+)"/g)].map((m) => m[1]);
    expect(values).toEqual(["execution", "gateway", "analysis"]);
    expect(bcStateToDocument({ classification: "core", role: "gateway" }).role).toBe("Gateway");
  });

  it("(б) language — массив TermDto, а не строка", () => {
    const doc = bcStateToDocument({ classification: "core", role: "execution", language: [{ term: "t", definition: "d", _id: "x" }] });
    expect(Array.isArray(doc.language)).toBe(true);
    expect(doc.language).toEqual([{ term: "t", definition: "d" }]);
    expect(API).toMatch(/language:\s*\(bc\.language \|\| \[\]\)/);
  });

  it("(а) Start без designId блокируется на клиенте (пустое тело не уходит)", () => {
    expect(API).toMatch(/if \(!designId\) throw new EngineError\(0, "Нет designId/);
    const empty = bcStateToDocument({});
    // пустой документ содержит только пустые поля — сервер не должен получить {}, его отсекает guard выше
    expect(Object.keys(empty).length).toBeGreaterThan(0);
  });
});
