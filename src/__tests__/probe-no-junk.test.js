/**
 * Пробы не создают мусор на контуре (владелец 2026-12-13: «на проде тестить мусором запрещаю»).
 *
 * Факт, который привёл к задаче: скрипты генерировали `crypto.randomUUID()` на каждый прогон и создавали НОВЫЙ
 * документ в реестре стенда. Так появились 43 строки «FE021 noop-probe» и 4 «FE-001 stage2 probe (corr)»;
 * Deprecated терминален и DELETE-маршрута нет, поэтому эти строки остались навсегда и владелец увидел их
 * в списке как «мусор».
 *
 * Правило теперь проверяется статически: ни один инструмент в `scripts/` не имеет права генерировать
 * designId случайно, а запись требует явного разрешения (`PROBE_ALLOW_WRITE=1`).
 *
 * Мутации: вернуть `crypto.randomUUID()` в stage2-* → тест краснеет; убрать гейт → краснеет.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// тест живёт в src/__tests__, каталог скриптов — в корне репозитория
const SCRIPTS = fileURLToPath(new URL("../../scripts/", import.meta.url));

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith(".mjs")) out.push(p);
  }
  return out;
}

const files = walk(SCRIPTS);
const rel = (p) => p.slice(SCRIPTS.length).replace(/\\/g, "/");

describe("Пробы: никакого мусора на контуре", () => {
  it("ни один скрипт не генерирует designId случайно", () => {
    // correlationId — законно (это не документ); запрещён именно СЛУЧАЙНЫЙ designId
    const offenders = files
      .filter((p) => /(designId|uuid)\s*=\s*(\(\)\s*=>\s*)?crypto\.randomUUID\(\)/.test(readFileSync(p, "utf8")))
      .map(rel);
    expect(offenders).toEqual([]);
  });

  it("stage2-* требуют разрешения на запись и фиксированный designId", () => {
    const stage2 = files.filter((p) => /stage2-/.test(rel(p)));
    expect(stage2.length).toBeGreaterThan(0);
    for (const p of stage2) {
      const src = readFileSync(p, "utf8");
      expect(src, `${rel(p)}: нет гейта записи`).toMatch(/resolveProbeWrite/);
      expect(src, `${rel(p)}: designId не из фикстуры`).toMatch(/PROBE\.designId/);
    }
  });

  it("гейт записи: без PROBE_ALLOW_WRITE=1 запись запрещена, прод-хост требует отдельного разрешения", async () => {
    const mod = await import("../../scripts/lib/probe-target.mjs");
    const saved = { ...process.env };
    try {
      delete process.env.PROBE_ALLOW_WRITE;
      expect(() => mod.resolveProbeWrite("t")).toThrow(/PROBE_ALLOW_WRITE/);
      process.env.PROBE_ALLOW_WRITE = "1";
      process.env.PROBE_BASE_URL = `https://${mod.PROD_HOST}/api/v1/bounded-contexts`;
      delete process.env.PROBE_ALLOW_PROD;
      expect(() => mod.resolveProbeBase()).toThrow(/PROD|стенд/i);
      process.env.PROBE_ALLOW_PROD = "1";
      delete process.env.PROBE_DESIGN_ID;
      expect(() => mod.resolveProbeWrite("t")).toThrow(/PROBE_DESIGN_ID/);
      process.env.PROBE_DESIGN_ID = "6139c4fe-6bfd-5d12-ab15-a04ae468efb5";
      expect(mod.resolveProbeWrite("t").designId).toBe("6139c4fe-6bfd-5d12-ab15-a04ae468efb5");
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });
});
