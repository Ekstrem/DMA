import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * FE-011 — демо-данные GitHub Pages из снимка живого реестра (14 контекстов XDiary/Chat).
 * Каждый тест = пункт «Критерии приёмки» карточки FE-011.
 */

import { listSnapshot, getSnapshotCanvas, snapshotLabel, SNAPSHOT_META, SNAPSHOT_DOCUMENTS, DEMO_CHAT } from "../lib/snapshot-api";
import { listCanvases, getCanvas, detailToBcState, RegistryError } from "../lib/registry-api";
import { registryModeLabel } from "../lib/registry-flow";

const DMA = path.resolve(fileURLToPath(new URL("../", import.meta.url)), "..");

describe("К1: Pages-сборка показывает 14 контекстов из снимка; документы полные", () => {
  it("реестр (без live): total 15 = 14 снимка + демо Chat; все 14 — реальные XDiary/Chat", async () => {
    const r = await listCanvases({ page: 1, pageSize: 50 });
    expect(SNAPSHOT_META.count).toBe(14);
    expect(r.total).toBe(15);
    expect(r.items.filter((i) => !i.demo).length).toBe(14);
    expect(r.items.find((i) => i.designId === DEMO_CHAT.designId)?.demo).toBe(true);
  });

  it("каждый из 14 документов открывается с реальными полями: inbound/outbound/language/relationships/decisions/assumptions", async () => {
    for (const item of SNAPSHOT_DOCUMENTS) {
      const d = await getCanvas(item.id);
      for (const k of ["inbound", "outbound", "language", "decisions", "assumptions", "relationships"]) {
        expect(Array.isArray(d[k]), `${item.name}.${k}`).toBe(true);
      }
      expect(d.sourceFields, `${item.name}.sourceFields`).toBeTruthy(); // provenance миграции сохранён
      expect(d.id).toBe(d.designId);
    }
  });

  it("реестр ищет и фильтрует по снимку (q/status), total — полный", () => {
    expect(listSnapshot({ q: "журнал" }).total).toBe(1);
    expect(listSnapshot({ status: "Draft" }).total).toBe(15);
    expect(listSnapshot({ status: "Published" }).total).toBe(0);
    expect(listSnapshot({ page: 1, pageSize: 10 }).items).toHaveLength(10);
  });

  it("чужой id → 404 (RegistryError), а не пустой документ", async () => {
    await expect(getCanvas("00000000-0000-0000-0000-000000000000")).rejects.toBeInstanceOf(RegistryError);
    await expect(getCanvas("00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({ status: 404 });
    expect(getSnapshotCanvas(DEMO_CHAT.id)).toBeNull(); // демо обрабатывается registry-flow
  });
});

describe("К2: снимок в репозитории как данные; ключ и URL стенда отсутствуют", () => {
  const dataDir = path.resolve(DMA, "src/data");

  it("src/data/bcc-snapshot.json существует и парсится", () => {
    const p = path.join(dataDir, "bcc-snapshot.json");
    expect(fs.existsSync(p)).toBe(true);
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    expect(j.items).toHaveLength(14);
    expect(j.count).toBe(14);
  });

  it("в src/data нет ts.net (URL стенда) и ключей", () => {
    const files = fs.readdirSync(dataDir);
    for (const f of files) {
      const t = fs.readFileSync(path.join(dataDir, f), "utf8");
      expect(t, `${f}: ts.net`).not.toMatch(/ts\.net/i);
      expect(t, `${f}: gravitee/api-key`).not.toMatch(/gravitee|api[-_]?key|authorization/i);
    }
  });

  it("поле source (URL стенда) удалено из снимка-данных", () => {
    const j = JSON.parse(fs.readFileSync(path.join(dataDir, "bcc-snapshot.json"), "utf8"));
    expect("source" in j).toBe(false);
    expect(j.fetchedAt).toMatch(/^2026-12-10/);
  });
});

describe("К3: обновление снимка — одна команда npm run snapshot", () => {
  it("скрипт объявлен в package.json", () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(DMA, "package.json"), "utf8"));
    expect(pkg.scripts.snapshot).toBe("node scripts/snapshot.mjs");
  });

  it("скрипт идемпотентен: повторный запуск даёт байт-то же содержимое", () => {
    const before = fs.readFileSync(path.resolve(DMA, "src/data/bcc-snapshot.json"), "utf8");
    execFileSync(process.execPath, [path.resolve(DMA, "scripts/snapshot.mjs")], { cwd: DMA, stdio: "pipe" });
    const after = fs.readFileSync(path.resolve(DMA, "src/data/bcc-snapshot.json"), "utf8");
    expect(after).toBe(before);
  });

  it("скрипт удаляет URL стенда из source и проверяет форму (count = items, id = designId, уникальные designId)", () => {
    const src = fs.readFileSync(path.resolve(DMA, "scripts/snapshot.mjs"), "utf8");
    expect(src).toMatch(/delete snap\.source/);
    expect(src).toMatch(/FORBIDDEN_HOST/);
    expect(src).toMatch(/id !== d\.designId/);
    expect(src).toMatch(/duplicate designId/);
  });
});

describe("К4: метка источника «snapshot · 2026-12-10 · 14» вместо live/demo", () => {
  it("registryModeLabel: live → preview·live·read-only; иначе — snapshot с датой и числом", () => {
    expect(registryModeLabel(true)).toBe("preview · live · read-only");
    expect(registryModeLabel(false, SNAPSHOT_META)).toBe("snapshot · 2026-12-10 · 14");
    expect(registryModeLabel(false, SNAPSHOT_META)).not.toMatch(/live|демо/i);
  });

  it("snapshotLabel совпадает с registryModeLabel (один источник)", () => {
    expect(snapshotLabel()).toBe(registryModeLabel(false, SNAPSHOT_META));
  });
});

describe("К5: named tests — маппинг detailToBcState на всех 14 без потерь, пустых строк 0", () => {
  it("маппинг всех 14: имя/status/version/enum обратные, счётчики совпадают, пустых строк 0", () => {
    for (const d of SNAPSHOT_DOCUMENTS) {
      const bc = detailToBcState(d);
      expect(bc.name, d.name).toBe(d.name);
      expect(bc._apiVersion).toBe(d.version);
      expect(bc._apiStatus).toBe("Draft");
      expect(bc._apiId).toBe(d.id);
      expect(bc._designId).toBe(d.designId);
      expect(bc.inbound.length, `${d.name}.inbound`).toBe(d.inbound.length);
      expect(bc.outbound.length, `${d.name}.outbound`).toBe(d.outbound.length);
      expect(bc.language.length, `${d.name}.language`).toBe(d.language.length);
      expect(bc.decisions.length, `${d.name}.decisions`).toBe(d.decisions.length);
      expect(bc.assumptions.length, `${d.name}.assumptions`).toBe(d.assumptions.length);
      expect(bc.dependencies.length, `${d.name}.dependencies`).toBe(d.relationships.length);
      // кто/что/формат сохраняются
      for (let i = 0; i < d.inbound.length; i++) {
        expect(bc.inbound[i].who).toBe(d.inbound[i].who);
        expect(bc.inbound[i].what).toBe(d.inbound[i].what);
        expect(bc.inbound[i].format).toBe(d.inbound[i].format);
      }
      for (let i = 0; i < d.outbound.length; i++) {
        expect(bc.outbound[i].whom).toBe(d.outbound[i].whom);
        expect(bc.outbound[i].format).toBe(d.outbound[i].format);
      }
      // пустых строк нет
      const rows = ["inbound", "outbound", "language", "decisions", "assumptions", "dependencies"].flatMap((k) => bc[k]);
      const empty = rows.filter((r) => Object.entries(r).every(([kk, v]) => kk === "_id" || v === "")).length;
      expect(empty, `${d.name}: пустых строк`).toBe(0);
    }
  });

  it("классификация/роль: enum обратные без подстановки (Core/Supporting/Generic, Execution/Gateway/Analysis)", () => {
    const seenC = new Set(), seenR = new Set();
    for (const d of SNAPSHOT_DOCUMENTS) {
      const bc = detailToBcState(d);
      seenC.add(bc.classification);
      seenR.add(bc.role);
      expect(["core", "supporting", "generic", ""]).toContain(bc.classification);
      expect(["execution", "gateway", "analysis", ""]).toContain(bc.role);
    }
    expect(seenC.has("supporting")).toBe(true);
  });

  it("relationships → dependencies с обратным маппингом pattern (без fallback)", () => {
    for (const d of SNAPSHOT_DOCUMENTS) {
      const bc = detailToBcState(d);
      d.relationships.forEach((r, i) => {
        expect(bc.dependencies[i].context).toBe(r.targetContext);
        expect(bc.dependencies[i].type, `${d.name}: ${r.pattern}`).not.toBe("SeparateWays");
      });
    }
  });
});

describe("К6: status показывается как есть (Draft) — станет Published после повторного импорта без правок клиента", () => {
  it("все 14 — Draft v1, маппинг не подменяет статус", () => {
    for (const d of SNAPSHOT_DOCUMENTS) {
      expect(d.status).toBe("Draft");
      expect(detailToBcState(d)._apiStatus).toBe("Draft");
    }
  });
});
