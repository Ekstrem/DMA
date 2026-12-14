/**
 * Сверка двух путей публикации снимка (@LM b55fe463, @DO e8d64254).
 *
 * Прибор `scripts/check-snapshot-parity.mjs` сравнивает СОСТАВ двух снимков (набор ключей + статусы),
 * а не байты: `fetchedAt` у путей разный по определению. Нужен, когда снимок BCC приходит либо из Loop
 * (`npm run snapshot`), либо от публикатора @DO (`publish-snapshot.py`) — чтобы «два пути» не стали
 * двумя источниками правды.
 *
 * Мутации: сравнивать только count (пропустив состав) или игнорировать статусы → красный.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = "scripts/check-snapshot-parity.mjs";
const TARGET = "src/data/bcc-snapshot.json";
const base = JSON.parse(readFileSync(TARGET, "utf8"));

const run = (candidate, target = TARGET) => {
  try {
    execFileSync(process.execPath, [SCRIPT, candidate, target], { stdio: "pipe" });
    return 0;
  } catch (e) {
    return e.status ?? 1;
  }
};

describe("Прибор сверки снимков: два пути публикации", () => {
  it("одинаковый состав → exit 0 (fetchedAt не сравнивается)", () => {
    const tmp = mkdtempSync(join(tmpdir(), "parity-"));
    try {
      const copy = { ...base, fetchedAt: "2026-01-01T00:00:00.000Z" };
      const p = join(tmp, "same.json");
      writeFileSync(p, JSON.stringify(copy));
      expect(run(p)).toBe(0);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("МУТАЦИЯ: усечённый состав → exit 1 (count совпал бы, состав — нет)", () => {
    const tmp = mkdtempSync(join(tmpdir(), "parity-"));
    try {
      const cut = { ...base, items: base.items.slice(0, 3), count: 3 };
      const p = join(tmp, "cut.json");
      writeFileSync(p, JSON.stringify(cut));
      expect(run(p)).toBe(1);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("расхождение статуса одного документа ловится", () => {
    const tmp = mkdtempSync(join(tmpdir(), "parity-"));
    try {
      const changed = JSON.parse(JSON.stringify(base));
      changed.items[0] = { ...changed.items[0], status: changed.items[0].status === "Draft" ? "Published" : "Draft" };
      const p = join(tmp, "status.json");
      writeFileSync(p, JSON.stringify(changed));
      expect(run(p)).toBe(1);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
