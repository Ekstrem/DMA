#!/usr/bin/env node
/**
 * Этап 2 FE-001: живой roundtrip BCC через Gravitee по §8 0-test-acceptance.md.
 *   Start → Save → Load → повторный Save → no-op → stale(409) → retry(correlation) → Publish → Revise → Deprecate
 *
 * Запуск:  node scripts/stage2-bcc.mjs
 *   BCC_BASE_URL      (обязателен) публичный Base URL края (префикс реестра включён)
 *   BCC_API_KEY_FILE  (или BCC_API_KEY) файл с ключом Gravitee ВНЕ репозитория
 *   BCC_API_KEY       значение ключа напрямую (для CI-секрета; не в коде)
 * Ключ НЕ печатается и НЕ коммитится. Создаёт новый designId; завершает документ статусом Deprecated.
 * Ожидания: Start/Save/Publish/Revise/Deprecate — 200; no-op — 200 без роста version; stale — 409.
 */
// FE-001 этап 2 — живой roundtrip BCC через Gravitee по §8 0-test-acceptance.md.
// Ключ читается из файла и НЕ печатается. Данные — новый designId (не чужой).
import fs from "node:fs";
import crypto from "node:crypto";

// Base URL края и ключ задаются ТОЛЬКО окружением: в репозитории не держим ни адрес стенда, ни путь к ключу.
const BASE = (process.env.BCC_BASE_URL || "").trim().replace(/\/+$/, "");
if (!BASE) {
  console.error("Нужен BCC_BASE_URL — публичный Base URL края (префикс реестра включён), например https://<host>/api/v1/bounded-contexts");
  process.exit(2);
}
const KEY = (process.env.BCC_API_KEY || (process.env.BCC_API_KEY_FILE ? fs.readFileSync(process.env.BCC_API_KEY_FILE, "utf8") : "")).trim();
if (!KEY) {
  console.error("Нужен ключ Gravitee: BCC_API_KEY (значение) или BCC_API_KEY_FILE (путь к файлу с ключом вне репозитория)");
  process.exit(2);
}
const H = { "X-Gravitee-Api-Key": KEY, "Content-Type": "application/json", Accept: "application/json" };

const out = [];
const log = (s) => { out.push(s); console.log(s); };
// ЗАПИСЬ ТОЛЬКО ПО ГЕЙТУ (владелец 2026-12-13: на проде тестить мусором запрещено). Раньше здесь был
// crypto.randomUUID() — каждый прогон создавал НОВЫЙ документ в реестре (так появились 43 «FE021 noop-probe»
// и 4 «FE-001 stage2 probe (corr)», которые уже не удалить: Deprecated терминален). Теперь designId —
// фиксированный (PROBE_DESIGN_ID или reuse-фикстура), запись требует PROBE_ALLOW_WRITE=1, прод-хост —
// PROBE_ALLOW_PROD=1.
import { resolveProbeWrite, failProbe } from "./lib/probe-target.mjs";
const PROBE = (() => { try { return resolveProbeWrite("stage2-bcc"); } catch (e) { failProbe(e); } })();
const uuid = () => PROBE.designId;

async function call(method, path, body, extraHeaders = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { ...H, ...extraHeaders },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
  return { status: res.status, json, text };
}

// Валидное тело по схеме StartCanvasRequest (additionalProperties=false — только эти поля)
function doc(over = {}) {
  return {
    name: "FE-001 stage2 probe",
    purpose: "Проверка этапа 2 FE-001: живой roundtrip через Gravitee",
    classification: "Supporting",
    role: "Execution",
    inbound: [{ who: "Пользователь", what: "тестовое событие", format: "JSON" }],
    outbound: [{ whom: "Аналитика", what: "событие создано", format: "Event" }],
    language: [{ term: "Probe", definition: "Тестовый термин" }],
    decisions: [{ text: "Решение этапа 2" }],
    assumptions: [{ text: "Допущение этапа 2" }],
    relationships: [{ targetContext: "Аналитика", pattern: "CustomerSupplier" }],
    sourceFields: { "probe.stage": "2", "probe.at": new Date().toISOString() },
    ...over,
  };
}

const designId = uuid();
const results = {};

// 1. Start
let r = await call("POST", "", { designId, ...doc() });
const idFromStart = r.json?.aggregateId ?? r.json?.id;
results.start = { status: r.status, aggregateId: idFromStart, idEqDesignId: idFromStart === designId, version: r.json?.version, status_: r.json?.status };
log(`1 Start: HTTP ${r.status} aggregateId=${idFromStart} (==designId: ${idFromStart === designId}) version=${r.json?.version} status=${r.json?.status}`);
const id = r.json?.aggregateId ?? r.json?.id;
if (!id) { log("СТОП: Start не вернул id: " + r.text.slice(0, 400));  process.exit(2); }

// 2. Load (roundtrip)
r = await call("GET", `/${encodeURIComponent(id)}`);
const loaded = r.json;
results.load = { status: r.status, name: loaded?.name, inbound: loaded?.inbound?.length, outbound: loaded?.outbound?.length, language: loaded?.language?.length, relationships: loaded?.relationships?.length, decisions: loaded?.decisions?.length, assumptions: loaded?.assumptions?.length, sourceFields: loaded?.sourceFields ? Object.keys(loaded.sourceFields).length : 0, idEq: loaded?.id === id, designIdEq: loaded?.designId === designId };
log(`2 Load: HTTP ${r.status} name="${loaded?.name}" inbound=${loaded?.inbound?.length} outbound=${loaded?.outbound?.length} language=${loaded?.language?.length} relationships=${loaded?.relationships?.length} decisions=${loaded?.decisions?.length} assumptions=${loaded?.assumptions?.length} sourceFields=${loaded?.sourceFields ? Object.keys(loaded.sourceFields).length : 0} id==designId=${loaded?.id === loaded?.designId}`);

// 3. SaveDraft (expectedVersion из загруженного документа)
let v = loaded?.version;
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...doc({ name: "FE-001 stage2 probe (save1)", purpose: "После первого Save" }) });
results.save1 = { status: r.status, version: r.json?.version };
log(`3 SaveDraft(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version}`);
v = r.json?.version ?? v;

// 4. Повторный Save (тот же id, не Start)
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...doc({ name: "FE-001 stage2 probe (save2)", purpose: "После второго Save" }) });
const sameDocAfterSave = (r.json?.aggregateId ?? r.json?.id) === id;
results.save2 = { status: r.status, version: r.json?.version, sameDocument: sameDocAfterSave };
log(`4 SaveDraft повторный(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version} тот же документ=${sameDocAfterSave}`);
v = r.json?.version ?? v;

// 5. No-op: тот же payload и expectedVersion
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...doc({ name: "FE-001 stage2 probe (save2)", purpose: "После второго Save" }) });
results.noop = { status: r.status, versionBefore: v, versionAfter: r.json?.version };
log(`5 No-op (тот же payload, expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version} (не должна вырасти)`);

// 6. Stale: старый expectedVersion
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: 1, ...doc({ name: "FE-001 stale" }) });
results.stale = { status: r.status, body: r.json?.error || r.json?.message || r.text.slice(0, 120) };
log(`6 Stale (expectedVersion=1 при текущей ${v}): HTTP ${r.status} → ${JSON.stringify(r.json?.error || r.json?.message || "").slice(0, 80)}`);

// 7. Retry с тем же X-Correlation-Id (идемпотентность)
const corr = uuid();
const b7 = { expectedVersion: v, ...doc({ name: "FE-001 stage2 probe (corr)" }) };
const r7a = await call("POST", `/${encodeURIComponent(id)}/draft`, b7, { "X-Correlation-Id": corr });
const r7b = await call("POST", `/${encodeURIComponent(id)}/draft`, b7, { "X-Correlation-Id": corr });
results.corr = { first: r7a.status, second: r7b.status, version1: r7a.json?.version, version2: r7b.json?.version, same: r7a.json?.version === r7b.json?.version };
log(`7 Retry с тем же X-Correlation-Id: HTTP ${r7a.status}/${r7b.status} version ${r7a.json?.version}/${r7b.json?.version} → не дублирует=${r7a.json?.version === r7b.json?.version}`);
v = r7b.json?.version ?? v;

// 8. Publish
r = await call("POST", `/${encodeURIComponent(id)}/publish`, { expectedVersion: v });
results.publish = { status: r.status, version: r.json?.version, status_: r.json?.status, error: r.json?.error || null, blockers: r.json?.blockers || null };
log(`8 Publish(expectedVersion=${v}): HTTP ${r.status} status=${r.json?.status} version=${r.json?.version} error=${JSON.stringify(r.json?.error || r.json?.blockers || "").slice(0, 140)}`);
let vP = r.json?.version ?? v;

// 9. Revise (Published → Draft)
r = await call("POST", `/${encodeURIComponent(id)}/revise`, { expectedVersion: vP });
results.revise = { status: r.status, version: r.json?.version, status_: r.json?.status, error: r.json?.error || null };
log(`9 Revise(expectedVersion=${vP}): HTTP ${r.status} status=${r.json?.status} version=${r.json?.version} error=${JSON.stringify(r.json?.error || "").slice(0, 120)}`);
let vR = r.json?.version ?? vP;

// 10. Deprecate
r = await call("POST", `/${encodeURIComponent(id)}/deprecate`, { expectedVersion: vR, reason: "Проверка этапа 2 FE-001 завершена" });
results.deprecate = { status: r.status, version: r.json?.version, status_: r.json?.status, error: r.json?.error || null };
log(`10 Deprecate(expectedVersion=${vR}): HTTP ${r.status} status=${r.json?.status} version=${r.json?.version} error=${JSON.stringify(r.json?.error || "").slice(0, 120)}`);

globalThis.__results = results;


console.log("\nRESULTS:", JSON.stringify(results, null, 1));
