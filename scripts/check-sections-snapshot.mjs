#!/usr/bin/env node
/**
 * Проверка нового шага snapshot.mjs для Command/Query/MV (опциональные снимки 03-ddd).
 * 1) без файлов — шаг ПРОПУСКАЕТСЯ, exit 0, bcc-снимок пишется;
 * 2) с файлами — пишутся cmd/query/mv-snapshot.json;
 * 3) битая форма (секция есть в sectionNames, нет в sourceText) — exit 1, ничего не пишется.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const SCRIPT = path.resolve("scripts/snapshot.mjs");
const mk = () => fs.mkdtempSync(path.join(os.tmpdir(), "dma-sections-"));

const bccDoc = { id: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", designId: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", name: "X", status: "Draft", version: 1, inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [], sourceFields: {} };
const adcDoc = { contextName: "C", aggregateName: "A", profile: null, sectionNames: ["1. Name"], sourceText: { "1. Name": "x" } };

function run(dir, extra = {}) {
  const src = path.join(dir, "src");
  const out = path.join(dir, "out");
  fs.mkdirSync(path.join(src, "docs/arch/design/migration/snapshot"), { recursive: true });
  fs.writeFileSync(path.join(src, "docs/arch/design/migration/snapshot/bcc-registry.snapshot.json"), JSON.stringify({ fetchedAt: "2026-12-10T07:48:49+00:00", count: 1, items: [bccDoc], ...(extra.registryTop ?? {}) }));
  fs.writeFileSync(path.join(src, "docs/arch/design/migration/snapshot/adc-aggregates.snapshot.json"), JSON.stringify({ artifact: "aggregate-design-canvas", fetchedAt: "2026-12-10T07:44:34+00:00", count: 1, items: [adcDoc] }));
  for (const [name, payload] of Object.entries(extra.sections ?? {})) {
    fs.writeFileSync(path.join(src, `docs/arch/design/migration/snapshot/${name}.snapshot.json`), JSON.stringify(payload));
  }
  let failed = false, stderr = "", stdout = "";
  try {
    stdout = execFileSync(process.execPath, [SCRIPT], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, SNAPSHOT_DIR: src, SNAPSHOT_OUT: out } }).toString();
  } catch (e) {
    failed = true;
    stderr = String(e.stderr || "");
    stdout = String(e.stdout || "");
  }
  return { failed, stderr, stdout, out };
}

const results = [];
const check = (name, cond, detail = "") => results.push({ name, ok: Boolean(cond), detail });

// 1. Без опциональных файлов
{
  const dir = mk();
  const r = run(dir);
  const files = fs.existsSync(r.out) ? fs.readdirSync(r.out).sort() : [];
  check("без файлов: exit 0", !r.failed, r.stderr.slice(0, 120));
  check("без файлов: bcc-snapshot записан", files.includes("bcc-snapshot.json"), files.join(","));
  check("без файлов: cmd/query/mv НЕ созданы", !files.some((f) => /^(cmd|query|mv)-snapshot\.json$/.test(f)), files.join(","));
  check("без файлов: пропуск отмечен в stdout", /пропущен — файла нет/.test(r.stdout), r.stdout.slice(0, 160));
  fs.rmSync(dir, { recursive: true, force: true });
}

// 2. С файлами — пишутся три снимка
{
  const dir = mk();
  const doc = (ctx) => ({ fetchedAt: "2026-12-10T07:44:34+00:00", count: 1, items: [{ contextName: ctx, sectionNames: ["1. Name", "2. Description"], sourceText: { "1. Name": "x", "2. Description": "y" } }] });
  const r = run(dir, { sections: { "command-apis": doc("C1"), "query-apis": doc("C2"), "materialized-views": doc("C3") } });
  const files = fs.existsSync(r.out) ? fs.readdirSync(r.out).sort() : [];
  check("с файлами: exit 0", !r.failed, r.stderr.slice(0, 160));
  for (const f of ["cmd-snapshot.json", "query-snapshot.json", "mv-snapshot.json"]) check(`с файлами: ${f} записан`, files.includes(f), files.join(","));
  const mv = files.includes("mv-snapshot.json") ? JSON.parse(fs.readFileSync(path.join(r.out, "mv-snapshot.json"), "utf8")) : null;
  check("с файлами: данные перенесены (contextName+секции)", mv?.items?.[0]?.contextName === "C3" && Object.keys(mv?.items?.[0]?.sourceText ?? {}).length === 2, JSON.stringify(mv?.items?.[0]?.contextName));
  fs.rmSync(dir, { recursive: true, force: true });
}

// 3. Битая форма (секция без текста) — отказ, файл не пишется
{
  const dir = mk();
  const broken = { fetchedAt: "2026-12-10T07:44:34+00:00", count: 1, items: [{ contextName: "C", sectionNames: ["3. Missing"], sourceText: {} }] };
  const r = run(dir, { sections: { "command-apis": broken } });
  check("битая форма: exit 1", r.failed, `failed=${r.failed}`);
  check("битая форма: причина названа", /нет в sourceText/.test(r.stderr), r.stderr.slice(0, 200));
  check("битая форма: cmd-snapshot НЕ записан", !fs.existsSync(path.join(r.out, "cmd-snapshot.json")), "");
  fs.rmSync(dir, { recursive: true, force: true });
}

let bad = 0;
for (const r of results) {
  if (!r.ok) bad += 1;
  console.log(`${r.ok ? "OK  " : "FAIL"} ${r.name}${r.ok ? "" : ` :: ${r.detail}`}`);
}
console.log(`\n${results.length - bad}/${results.length} PASSED`);
process.exit(bad ? 1 : 0);
