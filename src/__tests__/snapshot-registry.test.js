import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/**
 * FE-011 — демо-данные GitHub Pages из снимка живого реестра (14 контекстов XDiary/Chat).
 * Каждый тест = пункт «Критерии приёмки» карточки FE-011.
 */

import { listSnapshot, getSnapshotCanvas, snapshotLabel, SNAPSHOT_META, SNAPSHOT_DOCUMENTS, DEMO_CHAT, SNAPSHOT_STALE } from "../lib/snapshot-api";
import { listCanvases, getCanvas, detailToBcState, RegistryError } from "../lib/registry-api";
import { registryModeLabel, staleLabel, staleHint } from "../lib/registry-flow";

const DMA = path.resolve(fileURLToPath(new URL("../", import.meta.url)), "..");

describe("К1: Pages-сборка показывает все контексты снимка; документы полные", () => {
  it("реестр (без live): total = снимок + демо Chat; все документы снимка присутствуют", async () => {
    // ВИТРИНА зовёт без page/pageSize — получает весь реестр (2026-12-13: снимок стал 104 документа,
    // и жёсткий pageSize=50 обрезал бы группы)
    const r = await listCanvases({});
    // количество берём из данных: снимок пересъёмывается, состав реестра меняется (2026-12-11: 21 = 16 + 5 канвасов DTF)
    expect(SNAPSHOT_META.count).toBe(SNAPSHOT_DOCUMENTS.length);
    expect(r.total).toBe(SNAPSHOT_META.count + 1); // + демо Chat
    expect(r.items.filter((i) => !i.demo).length).toBe(SNAPSHOT_META.count);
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
    // статусы — из данных, не из ожидания «все Draft»: снимок перезаписывается `npm run snapshot`,
    // и после миграции/публикации @AR статусы в нём меняются (2026-12-10: 13 Published / 3 Draft)
    const byStatus = SNAPSHOT_DOCUMENTS.reduce((acc, d) => ({ ...acc, [d.status]: (acc[d.status] ?? 0) + 1 }), {});
    expect(listSnapshot({ q: "журнал" }).total).toBe(1);
    expect(listSnapshot({ status: "Draft" }).total).toBe((byStatus.Draft ?? 0) + 1); // + демо Chat (Draft)
    expect(listSnapshot({ status: "Published" }).total).toBe(byStatus.Published ?? 0);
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
    expect(j.items).toHaveLength(SNAPSHOT_META.count);
    expect(j.count).toBe(SNAPSHOT_META.count);
  });

  it("в src/data нет URL стенда (ts.net / stand.invalid) и значений-секретов", () => {
    const files = fs.readdirSync(dataDir);
    for (const f of files) {
      const t = fs.readFileSync(path.join(dataDir, f), "utf8");
      expect(t, `${f}: URL стенда`).not.toMatch(/ts\.net|stand\.invalid/i);
      expect(t, `${f}: значение-секрет`).not.toMatch(/(api[-_]?key|token|authorization|secret|password)["']?\s*[:=]\s*["']?[A-Za-z0-9_.-]{16,}["']?/i);
    }
  });

  it("поле source (URL стенда) удалено из снимка-данных", () => {
    const j = JSON.parse(fs.readFileSync(path.join(dataDir, "bcc-snapshot.json"), "utf8"));
    expect("source" in j).toBe(false);
    // дата снимка НЕ хардкодится: снимок обновляется (2026-12-13 — пересобран из живого реестра)
    expect(String(j.fetchedAt)).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });
});

describe("К3: обновление снимка — одна команда npm run snapshot", () => {
  it("скрипт объявлен в package.json", () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(DMA, "package.json"), "utf8"));
    expect(pkg.scripts.snapshot).toBe("node scripts/snapshot.mjs");
  });

  // Снимки лежат в Loop (рядом с DMA); в CI DMA один — эти проверки пропускаются, а не падают.
  const snapshotsAvailable = ["Loop", "Loop-fe"].some((d) => fs.existsSync(path.resolve(DMA, "..", d, "docs/arch/design/migration/snapshot/bcc-registry.snapshot.json")));
  const itWithSnapshots = snapshotsAvailable ? it : it.skip;

  itWithSnapshots("скрипт идемпотентен: повторный запуск даёт байт-то же содержимое", () => {
    // ВАЖНО (2026-12-13): тест обязан писать в TEMP, а не в src/data. Иначе прогон тестов перезаписывает
    // боевой снимок витрины снимком из Loop — и владелец видит устаревшие данные (ровно это и случилось:
    // 21 документ без CreditBank/EShop). Здесь проверяется СКРИПТ, а не содержимое репозитория.
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dma-idem-"));
    try {
      const out = path.join(tmp, "out");
      const run = () => execFileSync(process.execPath, [path.resolve(DMA, "scripts/snapshot.mjs")], { cwd: DMA, stdio: "pipe", env: { ...process.env, SNAPSHOT_OUT: out } });
      run();
      const before = fs.readFileSync(path.join(out, "bcc-snapshot.json"), "utf8");
      run();
      const after = fs.readFileSync(path.join(out, "bcc-snapshot.json"), "utf8");
      expect(after).toBe(before);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("скрипт ОТКАЗЫВАЕТ (exit 1, ничего не пишет) при утечке URL стенда — работает и в CI, на фикстуре", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dma-snap-"));
    try {
      const src = path.join(tmp, "src"), out = path.join(tmp, "out");
      for (const p of ["docs/arch/design/migration/snapshot"]) fs.mkdirSync(path.join(src, p), { recursive: true });
      const writeFixture = (name, snap) => fs.writeFileSync(path.join(src, "docs/arch/design/migration/snapshot", name), JSON.stringify(snap));
      // валидный агрегатный снимок + реестр с утечкой URL стенда
      writeFixture("adc-aggregates.snapshot.json", { artifact: "aggregate-design-canvas", fetchedAt: "2026-12-10T07:44:34+00:00", count: 1, items: [{ contextName: "C", aggregateName: "A", profile: null, sectionNames: ["1. Name"], sourceText: { "1. Name": "x" } }] });
      writeFixture("bcc-registry.snapshot.json", { source: "https://stand.invalid", fetchedAt: "2026-12-10T07:48:49+00:00", count: 1, items: [{ id: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", designId: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", name: "X", status: "Draft", version: 1, inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [], sourceFields: { note: "see https://stand.invalid" } }] });
      let failed = false, stderr = "";
      try {
        execFileSync(process.execPath, [path.resolve(DMA, "scripts/snapshot.mjs")], { cwd: DMA, stdio: "pipe", env: { ...process.env, SNAPSHOT_DIR: src, SNAPSHOT_OUT: out } });
      } catch (e) { failed = true; stderr = String(e.stderr || ""); }
      expect(failed).toBe(true);
      expect(stderr).toMatch(/отклонён/);
      expect(stderr).toMatch(/stand\.invalid/);
      expect(fs.existsSync(path.join(out, "bcc-snapshot.json"))).toBe(false); // утечка не записана
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("скрипт с валидной фикстурой пишет данные и удаляет source (SNAPSHOT_DIR/SNAPSHOT_OUT override)", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dma-snap-ok-"));
    try {
      const src = path.join(tmp, "src"), out = path.join(tmp, "out");
      fs.mkdirSync(path.join(src, "docs/arch/design/migration/snapshot"), { recursive: true });
      const doc = { id: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", designId: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", name: "X", status: "Draft", version: 1, inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [], sourceFields: {} };
      fs.writeFileSync(path.join(src, "docs/arch/design/migration/snapshot/bcc-registry.snapshot.json"), JSON.stringify({ source: "описание без адреса", fetchedAt: "2026-12-10T07:48:49+00:00", count: 1, items: [doc] }));
      fs.writeFileSync(path.join(src, "docs/arch/design/migration/snapshot/adc-aggregates.snapshot.json"), JSON.stringify({ artifact: "aggregate-design-canvas", fetchedAt: "2026-12-10T07:44:34+00:00", count: 1, items: [{ contextName: "C", aggregateName: "A", profile: null, sectionNames: ["1. Name"], sourceText: { "1. Name": "x" } }] }));
      execFileSync(process.execPath, [path.resolve(DMA, "scripts/snapshot.mjs")], { cwd: DMA, stdio: "pipe", env: { ...process.env, SNAPSHOT_DIR: src, SNAPSHOT_OUT: out } });
      const written = JSON.parse(fs.readFileSync(path.join(out, "bcc-snapshot.json"), "utf8"));
      expect(written.items).toHaveLength(1);
      expect("source" in written).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("скрипт удаляет URL стенда из source и проверяет форму (count = items, id = designId, уникальные designId)", () => {
    const src = fs.readFileSync(path.resolve(DMA, "scripts/snapshot.mjs"), "utf8");
    expect(src).toMatch(/delete snap\.source/);
    expect(src).toMatch(/FORBIDDEN_HOSTS/);
    expect(src).toMatch(/id !== d\.designId/);
    expect(src).toMatch(/duplicate designId/);
  });

  it("secret-guard: negative control — ловит значения-секреты (вкл. голый HTTP-заголовок), не срабатывает на текст канваса", () => {
    // regex — тот же, что в scripts/snapshot.mjs (sync-тест ниже проверяет совпадение)
    const RE = /(api[-_]?key|token|authorization|secret|password)["']?\s*[:=]\s*["']?([A-Za-z0-9_.-]{16,})["']?/gi;
    const walk = (v, acc) => {
      if (typeof v === "string") { const m = v.match(RE); if (m) acc.push(...m); }
      else if (v && typeof v === "object") Object.values(v).forEach((x) => walk(x, acc));
      return acc;
    };
    const secrets = [
      'apiKey = "AKIAIOSFODNN7EXAMPLE1234567890"',
      "api_key: 'sk-live-abcdefghijklmnop'",
      'Authorization: "Bearer-ABCDEFGHIJKLMNOPQRSTUVWXYZ"',
      'password: "correct-horse-battery"',
      "X-Gravitee-Api-Key: abcdefghijklmnop1234", // голый заголовок — типичный формат утечки
    ];
    const canvasText = [
      "вставляет **одно значение** — `apiKey`, полученное вне PWA",
      "Credentials: apiKey (пользовательский секрет, обязательный)",
      "tokenExpiry — метка времени",
      "short: 'abc'",
      "apiKey: 'tooshort'",
    ];
    expect(walk(secrets, []).length).toBe(5);
    expect(walk(canvasText, []).length).toBe(0);
    // regex в скрипке совпадает с проверенным здесь
    const src = fs.readFileSync(path.resolve(DMA, "scripts/snapshot.mjs"), "utf8");
    expect(src).toContain(RE.source);
  });
});

describe("К4: метка источника «snapshot · <дата> · <count>» вместо live/demo", () => {
  it("registryModeLabel: live → preview·live·read-only; иначе — snapshot с датой и числом", () => {
    expect(registryModeLabel(true)).toBe("preview · live");
    // метка теперь печатает ВРЕМЯ снимка (@LM af797f8e), а не только дату
    expect(registryModeLabel(false, SNAPSHOT_META)).toBe(`snapshot · ${String(SNAPSHOT_META.fetchedAt).slice(0, 16).replace("T", " ")}Z · ${SNAPSHOT_META.count}`);
    expect(registryModeLabel(false, SNAPSHOT_META)).not.toMatch(/live|демо/i);
  });

  it("snapshotLabel совпадает с registryModeLabel (один источник)", () => {
    expect(snapshotLabel()).toBe(registryModeLabel(false, SNAPSHOT_META));
  });
});

describe("К5: named tests — маппинг detailToBcState на всех документах снимка без потерь, пустых строк 0", () => {
  it("маппинг всех 14: имя/status/version/enum обратные, счётчики совпадают, пустых строк 0", () => {
    for (const d of SNAPSHOT_DOCUMENTS) {
      const bc = detailToBcState(d);
      expect(bc.name, d.name).toBe(d.name);
      expect(bc._apiVersion).toBe(d.version);
      expect(bc._apiStatus).toBe(d.status); // статус — как есть из документа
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

describe("К6: status показывается как есть — маппинг не подменяет статус документа", () => {
  it("каждый документ снимка сохраняет свой статус (Draft/Published/Deprecated), статусов вне enum нет", () => {
    const allowed = new Set(["Draft", "Published", "Deprecated"]);
    const seen = new Set();
    for (const d of SNAPSHOT_DOCUMENTS) {
      expect(allowed.has(d.status), `${d.name}: статус ${d.status}`).toBe(true);
      expect(detailToBcState(d)._apiStatus, d.name).toBe(d.status);
      seen.add(d.status);
    }
    expect(seen.size).toBeGreaterThan(0);
  });
});

/* ── Снимок агрегатов 03-ddd (решение владельца 2026-12-10 10:40, 6cca7d9e) ──
 * ВАЖНО (2026-12-10 17:50): вкладка 2 снова ФОРМА агрегата (каркас) — снимок агрегатов остаётся данными
 * (регенерируется `npm run snapshot`), но НЕ рендерится: см. skeleton-restore.test.jsx. */

import adc from "../data/adc-snapshot.json";

describe("К1 (агрегаты): данные снимка — структура и отсутствие выдуманных полей", () => {
  it("у каждого агрегата есть contextName/aggregateName/sectionNames/sourceText; секции совпадают с sourceText", () => {
    // количество НЕ фиксируем: снимок пересобирается из живого реестра (@DO e76cfa8 — 50 активных)
    expect(adc.count).toBe(adc.items.length);
    expect(adc.items.length).toBeGreaterThan(0);
    for (const a of adc.items) {
      for (const k of ["contextName", "aggregateName", "sectionNames", "sourceText"]) expect(a, `${a.contextDir}.${k}`).toHaveProperty(k);
      expect(a.aggregateName.trim().length).toBeGreaterThan(0);
      // sourceText бывает картой секций (03-ddd) и одной строкой markdown (живой реестр, @DO e76cfa8)
      const asText = typeof a.sourceText === "string" ? a.sourceText : null;
      for (const s of a.sectionNames) {
        if (asText) expect(asText, `${a.aggregateName}: ${s}`).toContain(s);
        else {
          expect(Object.keys(a.sourceText), `${a.aggregateName}: ${s}`).toContain(s);
          expect(String(a.sourceText[s]).trim().length, `${a.aggregateName}: ${s} пуст`).toBeGreaterThan(0);
        }
      }
    }
  });

  it("агрегаты связываются с контекстами реестра по contextName (пересечение непустое)", () => {
    const ctxNames = new Set(SNAPSHOT_DOCUMENTS.map((d) => d.name));
    const matched = adc.items.filter((a) => ctxNames.has(a.contextName));
    expect(matched.length).toBeGreaterThanOrEqual(8); // 8 из 14 контекстов реестра имеют агрегат в 03-ddd; остальные — в 6-msa/Board/Communication
  });

  it("клиент НЕ раскладывает sourceText по полям initAgg: в данных нет valueObjects/transitions и т.п.", () => {
    for (const a of adc.items) {
      for (const invented of ["valueObjects", "transitions", "invariants", "commands", "events", "tps"]) {
        expect(a, `${a.aggregateName}: выдуманное поле ${invented}`).not.toHaveProperty(invented);
      }
    }
  });

  it("в данных агрегатов нет URL стенда и значений-секретов (текст канваса с «apiKey» — не секрет)", () => {
    const raw = fs.readFileSync(path.resolve(DMA, "src/data/adc-snapshot.json"), "utf8");
    expect(raw).not.toMatch(/ts\.net|stand\.invalid/i);
    expect(raw).not.toMatch(/(api[-_]?key|token|authorization|secret|password)["']?\s*[:=]\s*["']?[A-Za-z0-9_.-]{16,}["']?/i);
  });
});

describe("FE-013/ADR-002: snapshot переносит только документ, не метаданные Loop", () => {
  it("stale (@AR b92686c2, окончательно): в src/data только {stale:true, since}; служебная причина (reason) НЕ переносится", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dma-snap-stale-"));
    const run = (top) => {
      const src = path.join(tmp, "src"), out = path.join(tmp, "out");
      fs.rmSync(src, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true });
      fs.mkdirSync(path.join(src, "docs/arch/design/migration/snapshot"), { recursive: true });
      const doc = { id: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", designId: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", name: "X", status: "Draft", version: 1, inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [], sourceFields: {} };
      fs.writeFileSync(path.join(src, "docs/arch/design/migration/snapshot/bcc-registry.snapshot.json"), JSON.stringify({ fetchedAt: "2026-12-10T07:48:49+00:00", count: 1, items: [doc], ...top }));
      fs.writeFileSync(path.join(src, "docs/arch/design/migration/snapshot/adc-aggregates.snapshot.json"), JSON.stringify({ artifact: "aggregate-design-canvas", fetchedAt: "2026-12-10T07:44:34+00:00", count: 1, items: [{ contextName: "C", aggregateName: "A", profile: null, sectionNames: ["1. Name"], sourceText: { "1. Name": "x" } }] }));
      execFileSync(process.execPath, [path.resolve(DMA, "scripts/snapshot.mjs")], { cwd: DMA, stdio: "pipe", env: { ...process.env, SNAPSHOT_DIR: src, SNAPSHOT_OUT: out } });
      return fs.readFileSync(path.join(out, "bcc-snapshot.json"), "utf8");
    };
    try {
      const raw = run({ stale: { reason: "Снят ДО повтора DO-007 (run-2026-12-10-b)… migration_status.py, lm e13d505", since: "2026-12-10T11:11Z", internal: "x" } });
      const parsed = JSON.parse(raw);
      const stale = parsed.stale;
      expect(stale).toEqual({ stale: true, since: "2026-12-10T11:11Z" }); // только машиночитаемый флаг
      // @AR 23ceafac: reason отсутствует РЕКУРСИВНО по всему объекту stale (и по всему документу),
      // чтобы ограниченная форма не пропустила причину вложенно (nested.reason, notes[], details{}…)
      const keysEverywhere = (v, acc = new Set()) => {
        if (Array.isArray(v)) v.forEach((x) => keysEverywhere(x, acc));
        else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { acc.add(k); keysEverywhere(x, acc); }
        return acc;
      };
      expect([...keysEverywhere(stale)].sort()).toEqual(["since", "stale"]);
      expect([...keysEverywhere(parsed)]).not.toContain("reason");
      expect(raw).not.toMatch(/DO-007|e13d505|migration_status|run-2026-12-10/); // служебные имена нигде в файле
      // негативный контроль самого теста: вложенная причина была бы поймана
      expect(keysEverywhere({ stale: true, nested: { reason: "x" } })).toContain("reason");
      // снимок актуален (после пересъёма @DO): флага нет — метка исчезает сама
      const fresh = run({});
      expect("stale" in JSON.parse(fresh)).toBe(false);
      expect("source" in JSON.parse(fresh)).toBe(false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("реестр: метка по флагу SNAPSHOT_STALE; подсказка — фиксированный текст без служебной причины", () => {
    // Форма флага — инвариант (проверяется на литерале), наличие во данных — факт снимка:
    // снимок переснят 2026-12-10 14:44 → stale отсутствует, метки на экране нет; служебная причина не переносится никогда.
    const flagged = { stale: true, since: "2026-12-10T11:11Z" };
    expect(staleLabel(flagged)).toBe("снимок устарел · статусы не актуальны");
    expect(staleHint(flagged)).toMatch(/Снимок снят до последней миграции/);
    expect(staleHint(flagged)).not.toMatch(/DO-007|e13d505|migration_status/);
    expect(staleLabel(null)).toBeNull();
    expect(staleHint(null)).toBe("");
    expect(staleLabel(SNAPSHOT_STALE)).toBe(SNAPSHOT_STALE ? "снимок устарел · статусы не актуальны" : null);
    expect(SNAPSHOT_STALE ?? {}).not.toHaveProperty("reason"); // причина (@AR b92686c2) в данные не попадает
  });

  it("verification (ADR-002): null проходит; object с result ∈ {consistent, drift, unverifiable} проходит; иное — отказ", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dma-snap-verif-"));
    const run = (verification) => {
      const src = path.join(tmp, "src"), out = path.join(tmp, "out");
      fs.rmSync(src, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true });
      fs.mkdirSync(path.join(src, "docs/arch/design/migration/snapshot"), { recursive: true });
      const doc = { id: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", designId: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", name: "X", status: "Published", version: 2, inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [], sourceFields: {}, verification };
      fs.writeFileSync(path.join(src, "docs/arch/design/migration/snapshot/bcc-registry.snapshot.json"), JSON.stringify({ fetchedAt: "2026-12-10T07:48:49+00:00", count: 1, items: [doc] }));
      fs.writeFileSync(path.join(src, "docs/arch/design/migration/snapshot/adc-aggregates.snapshot.json"), JSON.stringify({ artifact: "aggregate-design-canvas", fetchedAt: "2026-12-10T07:44:34+00:00", count: 1, items: [{ contextName: "C", aggregateName: "A", profile: null, sectionNames: ["1. Name"], sourceText: { "1. Name": "x" } }] }));
      try {
        execFileSync(process.execPath, [path.resolve(DMA, "scripts/snapshot.mjs")], { cwd: DMA, stdio: "pipe", env: { ...process.env, SNAPSHOT_DIR: src, SNAPSHOT_OUT: out } });
        return { ok: true, written: JSON.parse(fs.readFileSync(path.join(out, "bcc-snapshot.json"), "utf8")) };
      } catch (e) { return { ok: false, stderr: String(e.stderr || "") }; }
    };
    try {
      expect(run(null).ok).toBe(true);
      expect(run({ verifiedAt: "2026-12-10T12:00:00Z", result: "consistent", serviceSha: "abc", evidence: "run-x" }).ok).toBe(true);
      expect(run({ result: "drift" }).ok).toBe(true);
      expect(run({ result: "unverifiable" }).ok).toBe(true);
      expect(run([]).ok).toBe(false);                                   // массив — не объект проверки
      expect(run({ result: "ok" }).ok).toBe(false);                     // вне enum
      expect(run("consistent").ok).toBe(false);                         // строка — не объект
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
