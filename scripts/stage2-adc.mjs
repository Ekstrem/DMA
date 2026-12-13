#!/usr/bin/env node
/**
 * Этап 2 FE-002: живой roundtrip Aggregate Design Canvas через Gravitee по §8 0-test-acceptance.md.
 *   Start → Load → SaveDraft → повторный Save → no-op → stale(409) → retry(correlation) → Publish → Revise → Deprecate
 *
 * Запуск (ключ вне репозитория, никогда не печатается):
 *   BCC_BASE_URL=https://<host>/api/v1/aggregate-designs \
 *   BCC_API_KEY_FILE=<путь к файлу с ключом> node scripts/stage2-adc.mjs
 *
 * Тело запроса — строго по DTO `DocumentContent` (aggregate-design-domain/src/model.rs):
 * обязательны name и createdWhen, все прочие поля с #[serde(default)] (Draft допускает неполноту).
 * Start дополнительно требует designId и aggregateKey.
 *
 * Если write ещё не открыт (POST → 404/405) — сообщает и выходит с кодом 3, ничего не создавая.
 */
import fs from "node:fs";
import crypto from "node:crypto";

const BASE = (process.env.BCC_BASE_URL || "").trim().replace(/\/+$/, "");
if (!BASE) {
  console.error("Нужен BCC_BASE_URL — публичный Base URL края aggregate-designs, например https://<host>/api/v1/aggregate-designs");
  process.exit(2);
}
const KEY = (process.env.BCC_API_KEY || (process.env.BCC_API_KEY_FILE ? fs.readFileSync(process.env.BCC_API_KEY_FILE, "utf8") : "")).trim();
if (!KEY) {
  console.error("Нужен ключ Gravitee: BCC_API_KEY (значение) или BCC_API_KEY_FILE (путь к файлу вне репозитория)");
  process.exit(2);
}

const H = { "X-Gravitee-Api-Key": KEY, "Content-Type": "application/json", Accept: "application/json" };
const log = (s) => console.log(s);

async function call(method, path, body, extra = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...H, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* не JSON */ }
  return { status: res.status, json, text };
}

const createdWhen = new Date().toISOString();
// ЗАПИСЬ ТОЛЬКО ПО ГЕЙТУ (владелец 2026-12-13: на проде тестить мусором запрещено). Раньше здесь был
// crypto.randomUUID() — каждый прогон создавал НОВЫЙ документ в реестре (так появились 43 «FE021 noop-probe»
// и 4 «FE-001 stage2 probe (corr)», которые уже не удалить: Deprecated терминален). Теперь designId —
// фиксированный (PROBE_DESIGN_ID или reuse-фикстура), запись требует PROBE_ALLOW_WRITE=1, прод-хост —
// PROBE_ALLOW_PROD=1.
import { resolveProbeWrite, failProbe } from "./lib/probe-target.mjs";
const PROBE = (() => { try { return resolveProbeWrite("stage2-adc"); } catch (e) { failProbe(e); } })();
const designId = PROBE.designId;
const aggregateKey = `FE-002-probe-${designId.slice(0, 8)}`;

/**
 * Поля DTO DocumentContent. name/createdWhen обязательны; коллекции с #[serde(default)] — необязательны.
 * commands/events/states/transitions заполняем, чтобы Publish мог пройти валидацию полноты:
 * Publish требует «at least one Handled Command» и «at least one Created Event or noEventsReason»
 * (Draft этого не требует — неполнота допустима только в черновике).
 * Обязательные поля внутри элементов: command — name+description; event — name+when;
 * state — name+isInitial+isTerminal; transition — from+command+to.
 */
function content(over = {}) {
  return {
    name: "FE-002 stage2 probe",
    createdWhen,
    description: "Проверка этапа 2 FE-002: живой roundtrip ADC через Gravitee",
    commands: [{ name: "CreateProbe", description: "Создать пробный агрегат", initialState: "Draft" }],
    events: [{ name: "ProbeCreated", when: "CreateProbe" }],
    states: [
      { name: "Draft", isInitial: true, isTerminal: false },
      { name: "Done", isInitial: false, isTerminal: true },
    ],
    valueObjects: [{ name: "Probe", isRoot: true }],
    transitions: [{ from: "Draft", command: "CreateProbe", to: "Done" }],
    sourceFields: { "probe.stage": "2", "probe.service": "aggregate-designs" },
    ...over,
  };
}

const results = {};
const idOf = (j) => j?.aggregateDesignId ?? j?.aggregateId ?? j?.id;

// 1. Start
let r = await call("POST", "", { designId, aggregateKey, ...content() });
const id = idOf(r.json);
results.start = { status: r.status, id, version: r.json?.version, status_: r.json?.status };
log(`1 Start: HTTP ${r.status} id=${id ?? "—"} version=${r.json?.version ?? "—"} status=${r.json?.status ?? "—"}`);
if (!id) {
  if (r.status === 404 || r.status === 405) {
    log(`СТОП: write-маршрут ADC закрыт на шлюзе (POST → ${r.status}). Нужен @DO: POST-флоу + CORS по образцу BCC.`);
    process.exit(3);
  }
  log(`СТОП: Start не вернул идентификатор: ${r.text.slice(0, 400)}`);
  process.exit(1);
}

// 2. Load
r = await call("GET", `/${encodeURIComponent(id)}`);
const loaded = r.json;
results.load = {
  status: r.status,
  name: loaded?.name,
  aggregateKey: loaded?.aggregateKey,
  status_: loaded?.status,
  version: loaded?.version,
  sourceFields: loaded?.sourceFields ? Object.keys(loaded.sourceFields).length : 0,
};
log(`2 Load: HTTP ${r.status} name="${loaded?.name}" aggregateKey=${loaded?.aggregateKey} status=${loaded?.status} v${loaded?.version} sourceFields=${results.load.sourceFields}`);

// 3. SaveDraft
let v = loaded?.version ?? 1;
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...content({ name: "FE-002 stage2 probe (save1)", description: "После первого Save" }) });
results.save1 = { status: r.status, version: r.json?.version };
log(`3 SaveDraft(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version ?? "—"}`);
v = r.json?.version ?? v;

// 4. Повторный Save — тот же документ (не Start)
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...content({ name: "FE-002 stage2 probe (save2)", description: "После второго Save" }) });
const sameDoc = idOf(r.json) === id;
results.save2 = { status: r.status, version: r.json?.version, sameDocument: sameDoc };
log(`4 SaveDraft повторный(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version ?? "—"} тот же документ=${sameDoc}`);
v = r.json?.version ?? v;

// 5. No-op: тот же payload и expectedVersion — версия не растёт
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...content({ name: "FE-002 stage2 probe (save2)", description: "После второго Save" }) });
results.noop = { status: r.status, before: v, after: r.json?.version };
log(`5 No-op(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version ?? "—"} (не должна вырасти)`);

// 6. Stale expectedVersion → 409
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: 1, ...content({ name: "FE-002 stale" }) });
results.stale = { status: r.status, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`6 Stale(expectedVersion=1 при ${v}): HTTP ${r.status} ${JSON.stringify(results.stale.reasons ?? "").slice(0, 120)}`);

// 7. Retry с тем же X-Correlation-Id — не дублирует
const corr = crypto.randomUUID();
const body7 = { expectedVersion: v, ...content({ name: "FE-002 stage2 probe (corr)" }) };
const r7a = await call("POST", `/${encodeURIComponent(id)}/draft`, body7, { "X-Correlation-Id": corr });
const r7b = await call("POST", `/${encodeURIComponent(id)}/draft`, body7, { "X-Correlation-Id": corr });
results.corr = { first: r7a.status, second: r7b.status, v1: r7a.json?.version, v2: r7b.json?.version, same: r7a.json?.version === r7b.json?.version };
log(`7 Retry(correlation): HTTP ${r7a.status}/${r7b.status} version ${r7a.json?.version}/${r7b.json?.version} не дублирует=${results.corr.same}`);
v = r7b.json?.version ?? v;

// 8. Publish — может требовать полноты документа (Draft допускает неполноту)
r = await call("POST", `/${encodeURIComponent(id)}/publish`, { expectedVersion: v });
results.publish = { status: r.status, status_: r.json?.status, version: r.json?.version, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`8 Publish(expectedVersion=${v}): HTTP ${r.status} status=${r.json?.status ?? "—"} ${JSON.stringify(results.publish.reasons ?? "").slice(0, 140)}`);
let vP = r.json?.version ?? v;

// 9. Revise (Published → Draft)
r = await call("POST", `/${encodeURIComponent(id)}/revise`, { expectedVersion: vP });
results.revise = { status: r.status, status_: r.json?.status, version: r.json?.version, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`9 Revise(expectedVersion=${vP}): HTTP ${r.status} status=${r.json?.status ?? "—"} ${JSON.stringify(results.revise.reasons ?? "").slice(0, 120)}`);
let vR = r.json?.version ?? vP;

// 10. Deprecate
r = await call("POST", `/${encodeURIComponent(id)}/deprecate`, { expectedVersion: vR, reason: "Проверка этапа 2 FE-002 завершена" });
results.deprecate = { status: r.status, status_: r.json?.status, version: r.json?.version, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`10 Deprecate(expectedVersion=${vR}): HTTP ${r.status} status=${r.json?.status ?? "—"} ${JSON.stringify(results.deprecate.reasons ?? "").slice(0, 120)}`);

console.log("\nRESULTS:", JSON.stringify(results, null, 1));
