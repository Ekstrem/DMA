/**
 * Приборы не ходят на прод по умолчанию (владелец 2026-12-13/14: «на проде тестить мусором запрещаю»).
 *
 * Факт: `check-*`, `measure-*`, `verify-*`, `refresh-snapshot-live` держали адрес продуктового стенда как
 * ЗНАЧЕНИЕ ПО УМОЛЧАНИЮ — любой запуск без env шёл на прод. Оттуда 43 «FE021 noop-probe», 4 «FE-001 stage2
 * probe (corr)» и фикстура «probe: sourceFields diff», которую владелец увидел в списке.
 *
 * Правило (проверяется здесь): адрес берётся только из env через `scripts/lib/target.mjs`; прод-хост живёт
 * ТОЛЬКО в этом модуле и допускается лишь при `PROBE_ALLOW_PROD=1`.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBase, resolveHost, PROD_HOST } from "../../scripts/lib/target.mjs";

const SCRIPTS = fileURLToPath(new URL("../../scripts/", import.meta.url));
const LIB = join(SCRIPTS, "lib");

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith(".mjs")) out.push(p);
  }
  return out;
}

const files = walk(SCRIPTS).filter((p) => !p.startsWith(LIB));
const rel = (p) => p.slice(SCRIPTS.length).replace(/\\/g, "/");

describe("Прод не дефолт для приборов", () => {
  it("ни один прибор вне lib/ не содержит адреса продуктового стенда", () => {
    const offenders = files.filter((p) => readFileSync(p, "utf8").includes(PROD_HOST)).map(rel);
    expect(offenders).toEqual([]);
  });

  it("ключ прода тоже не дефолт: путь к файлу ключа не зашит ни в одном приборе", () => {
    const offenders = files.filter((p) => /secrets[\\/]bcc-preview-apikey/.test(readFileSync(p, "utf8"))).map(rel);
    expect(offenders).toEqual([]);
  });

  it("МУТАЦИЯ: без env прибор обязан отказаться (exit 2), а не идти на прод", () => {
    const saved = { ...process.env };
    try {
      delete process.env.LIVE_HOST;
      delete process.env.BCC_BASE_URL;
      expect(() => resolveHost("LIVE_HOST")).toThrow(/не задан/);
      expect(() => resolveBase("BCC_BASE_URL")).toThrow(/не задан/);
    } finally {
      Object.assign(process.env, saved);
    }
  });

  it("прод-хост без PROBE_ALLOW_PROD=1 отклоняется, с ним — разрешается", () => {
    const saved = { ...process.env };
    try {
      process.env.LIVE_HOST = `https://${PROD_HOST}`;
      delete process.env.PROBE_ALLOW_PROD;
      expect(() => resolveHost("LIVE_HOST")).toThrow(/PROBE_ALLOW_PROD/);
      process.env.PROBE_ALLOW_PROD = "1";
      expect(resolveHost("LIVE_HOST")).toBe(`https://${PROD_HOST}`);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });

  it("тестовый контур принимается без разрешений, хвостовой слэш убирается", () => {
    const saved = { ...process.env };
    try {
      process.env.BCC_BASE_URL = "https://test-contour.local/api/v1/bounded-contexts/";
      delete process.env.PROBE_ALLOW_PROD;
      expect(resolveBase("BCC_BASE_URL")).toBe("https://test-contour.local/api/v1/bounded-contexts");
    } finally {
      Object.assign(process.env, saved);
    }
  });
});
