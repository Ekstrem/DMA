/**
 * Белый список проектов в валидаторе снимка убран (@LM c74483bf).
 *
 * Факт: в реестре пять проектов (XDiary, Chat, DTF, EShop, CreditBank), а `scripts/snapshot.mjs` держал
 * константу `["XDiary","Chat","DTF"]` и ОТВЕРГАЛ легальный BCC-снимок на 52 — @AR не смог бы пересобрать
 * Loop-снимок, и витрина навсегда осталась бы на ручном пути публикации.
 *
 * Правило: проверяем ФОРМУ (непустая строка ≤40 либо null), а не перечень — перечень проектов это данные
 * реестра, а не константа клиента.
 *
 * ПРИМЕЧАНИЕ: snapshot.mjs обрабатывает и ADC-снимок; в тесте его нет, поэтому общий код выхода может быть 1.
 * Проверяем то, что важно: записан ли BCC-файл и с каким составом.
 */
import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_SRC = readFileSync(new URL("../../scripts/snapshot.mjs", import.meta.url), "utf8");
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const BASE = JSON.parse(readFileSync(new URL("../data/bcc-snapshot.json", import.meta.url), "utf8"));

const stripVersion = (items) => items.map(({ version, ...rest }) => rest);

/** Прогон snapshot.mjs на временном Loop-каталоге: возвращает записанный BCC-снимок (или null). */
const runSnapshot = (items) => {
  const tmp = mkdtempSync(join(tmpdir(), "snap-"));
  try {
    const dir = join(tmp, "loop", "docs", "arch", "design", "migration", "snapshot");
    mkdirSync(dir, { recursive: true });
    const out = join(tmp, "out");
    writeFileSync(join(dir, "bcc-registry.snapshot.json"), JSON.stringify({ fetchedAt: BASE.fetchedAt, count: items.length, items }));
    try {
      execFileSync(process.execPath, ["scripts/snapshot.mjs"], { cwd: ROOT, env: { ...process.env, SNAPSHOT_DIR: join(tmp, "loop"), SNAPSHOT_OUT: out }, stdio: "pipe" });
    } catch {
      /* общий код может быть 1 из-за отсутствующего ADC-снимка — не важно для этой проверки */
    }
    const file = join(out, "bcc-snapshot.json");
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
};

describe("Валидатор снимка: проекты не перечисляются константой", () => {
  it("в коде нет жёсткого списка проектов", () => {
    expect(SCRIPT_SRC).not.toMatch(/\["XDiary",\s*"Chat"/);
    expect(SCRIPT_SRC).toMatch(/project должен быть непустой строкой/);
  });

  it("снимок с EShop/CreditBank принимается: 52 документа, формат ADR-005", () => {
    const items = stripVersion(BASE.items);
    expect(items.some((d) => d.project === "EShop"), "в данных должен быть EShop").toBe(true);
    expect(items.some((d) => d.project === "CreditBank"), "в данных должен быть CreditBank").toBe(true);
    const written = runSnapshot(items);
    expect(written, "BCC-снимок должен быть записан, а не отклонён").not.toBeNull();
    expect(written.items.length).toBe(items.length);
    expect([...new Set(written.items.map((d) => d.project))].sort()).toEqual(["Chat", "CreditBank", "DTF", "EShop", "XDiary"]);
  });

  it("МУТАЦИЯ: пустая строка в project — отклоняется (форма важнее перечня)", () => {
    const items = stripVersion(BASE.items).map((d, i) => (i === 0 ? { ...d, project: "  " } : d));
    expect(runSnapshot(items), "снимок с пустым project не должен записываться").toBeNull();
  });
});
