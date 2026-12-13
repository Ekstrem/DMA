#!/usr/bin/env node
/**
 * FE-005 этап 2: живой roundtrip Materialized Views через Gravitee по §8 0-test-acceptance.md.
 *   Start → Load → SaveDraft → повторный Save → no-op → stale(409) → retry(correlation) → Publish → Revise → Deprecate
 *
 * Запуск (ключ вне репозитория, не печатается):
 *   BCC_BASE_URL=https://<host>/api/v1/materialized-views \
 *   BCC_API_KEY_FILE=<путь к файлу с ключом> node scripts/stage2-mv.mjs
 *
 * Тело — по 3-command-api MV 0.1: Start требует designId, contextName, views;
 * ViewDefinition требует viewKey, tableName, type, queryApi, readModelClass, columns, projections, indexes.
 * MV-специфика: viewKey выводит СЕРВЕР из tableName — после Start документ перечитывается (GET /{id}),
 * ключи берутся из ответа, не вычисляются клиентом.
 */
import fs from "node:fs";
import crypto from "node:crypto";

const BASE = (process.env.BCC_BASE_URL || "").trim().replace(/\/+$/, "");
if (!BASE) {
  console.error("Нужен BCC_BASE_URL — публичный Base URL края materialized-views, например https://<host>/api/v1/materialized-views");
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
  const res = await fetch(BASE + path, { method, headers: { ...H, ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* не JSON */ }
  return { status: res.status, json, text };
}

// ЗАПИСЬ ТОЛЬКО ПО ГЕЙТУ (владелец 2026-12-13: на проде тестить мусором запрещено). Раньше здесь был
// crypto.randomUUID() — каждый прогон создавал НОВЫЙ документ в реестре (так появились 43 «FE021 noop-probe»
// и 4 «FE-001 stage2 probe (corr)», которые уже не удалить: Deprecated терминален). Теперь designId —
// фиксированный (PROBE_DESIGN_ID или reuse-фикстура), запись требует PROBE_ALLOW_WRITE=1, прод-хост —
// PROBE_ALLOW_PROD=1.
import { resolveProbeWrite, failProbe } from "./lib/probe-target.mjs";
const PROBE = (() => { try { return resolveProbeWrite("stage2-mv"); } catch (e) { failProbe(e); } })();
const designId = PROBE.designId;
const suffix = designId.slice(0, 8);
const contextName = `FE-005 probe ${suffix}`;
const tableName = `fe005_probe_${suffix.replace(/-/g, "_")}`;

/** Документ по канону MV: одна основная проекция с PK-индексом. */
function content(over = {}) {
  return {
    contextName,
    views: [
      {
        viewKey: `fe005-probe-${suffix}`,
        tableName,
        type: "Основная",
        queryApi: "GET /api/v1/probe/{id}",
        readModelClass: "ProbeReadModel",
        columns: [{ column: "id", dbType: "uuid", source: "ProbeCreated.AggregateId", queryDto: "id" }],
        projections: [{ event: "ProbeCreated", action: "INSERT", affected: ["id"] }],
        indexes: ["PK: id"],
        // MV requires queryContract even at Start: "View ... requires queryContract for filter/sort index proof"
        queryContract: { filters: [], sort: [], pagination: { defaultPageSize: 20, maxPageSize: 100 } },
      },
    ],
    ...over,
  };
}

const results = {};
const idOf = (j) => j?.materializedViewId ?? j?.id;

// 1. Start
let r = await call("POST", "", { designId, ...content() });
const id = idOf(r.json);
results.start = { status: r.status, id, version: r.json?.version, status_: r.json?.status };
log(`1 Start: HTTP ${r.status} id=${id ?? "—"} version=${r.json?.version ?? "—"} status=${r.json?.status ?? "—"}`);
if (!id) {
  if (r.status === 404 || r.status === 405) {
    log(`СТОП: write-маршрут MV закрыт на шлюзе (POST → ${r.status}).`);
    process.exit(3);
  }
  log(`СТОП: Start не вернул идентификатор: ${r.text.slice(0, 400)}`);
  process.exit(1);
}

// 2. Load (MV: viewKey выводит сервер — берём из перечитанного документа)
r = await call("GET", `/${encodeURIComponent(id)}`);
const loaded = r.json;
const serverKey = loaded?.views?.[0]?.viewKey;
results.load = { status: r.status, contextName: loaded?.contextName, views: loaded?.views?.length, serverViewKey: serverKey, status_: loaded?.status, version: loaded?.version };
log(`2 Load: HTTP ${r.status} contextName="${loaded?.contextName}" views=${loaded?.views?.length} serverViewKey=${serverKey ?? "—"} status=${loaded?.status} v${loaded?.version}`);

// 3. SaveDraft
let v = loaded?.version ?? 1;
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...content({ contextName: `${contextName} (save1)` }) });
results.save1 = { status: r.status, version: r.json?.version };
log(`3 SaveDraft(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version ?? "—"}`);
v = r.json?.version ?? v;

// 4. Повторный Save — тот же документ
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...content({ contextName: `${contextName} (save2)` }) });
const sameDoc = idOf(r.json) === id;
results.save2 = { status: r.status, version: r.json?.version, sameDocument: sameDoc };
log(`4 SaveDraft повторный(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version ?? "—"} тот же документ=${sameDoc}`);
v = r.json?.version ?? v;

// 5. No-op
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...content({ contextName: `${contextName} (save2)` }) });
results.noop = { status: r.status, before: v, after: r.json?.version };
log(`5 No-op(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version ?? "—"} (не должна вырасти)`);

// 6. Stale
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: 1, ...content({ contextName: "FE-005 stale" }) });
results.stale = { status: r.status, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`6 Stale(expectedVersion=1 при ${v}): HTTP ${r.status} ${JSON.stringify(results.stale.reasons ?? "").slice(0, 120)}`);

// 7. Retry с тем же X-Correlation-Id
const corr = crypto.randomUUID();
const body7 = { expectedVersion: v, ...content({ contextName: `${contextName} (corr)` }) };
const r7a = await call("POST", `/${encodeURIComponent(id)}/draft`, body7, { "X-Correlation-Id": corr });
const r7b = await call("POST", `/${encodeURIComponent(id)}/draft`, body7, { "X-Correlation-Id": corr });
results.corr = { first: r7a.status, second: r7b.status, v1: r7a.json?.version, v2: r7b.json?.version, same: r7a.json?.version === r7b.json?.version };
log(`7 Retry(correlation): HTTP ${r7a.status}/${r7b.status} version ${r7a.json?.version}/${r7b.json?.version} не дублирует=${results.corr.same}`);
v = r7b.json?.version ?? v;

// 8. Publish (MV требует PK/Unique + queryContract + покрытие фильтров/сортировок — причины печатаем)
r = await call("POST", `/${encodeURIComponent(id)}/publish`, { expectedVersion: v });
results.publish = { status: r.status, status_: r.json?.status, version: r.json?.version, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`8 Publish(expectedVersion=${v}): HTTP ${r.status} status=${r.json?.status ?? "—"} ${JSON.stringify(results.publish.reasons ?? "").slice(0, 200)}`);
let vP = r.json?.version ?? v;

// 9. Revise
r = await call("POST", `/${encodeURIComponent(id)}/revise`, { expectedVersion: vP });
results.revise = { status: r.status, status_: r.json?.status, version: r.json?.version, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`9 Revise(expectedVersion=${vP}): HTTP ${r.status} status=${r.json?.status ?? "—"} ${JSON.stringify(results.revise.reasons ?? "").slice(0, 120)}`);
let vR = r.json?.version ?? vP;

// 10. Deprecate
r = await call("POST", `/${encodeURIComponent(id)}/deprecate`, { expectedVersion: vR, reason: "Проверка этапа 2 FE-005 завершена" });
results.deprecate = { status: r.status, status_: r.json?.status, version: r.json?.version, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`10 Deprecate(expectedVersion=${vR}): HTTP ${r.status} status=${r.json?.status ?? "—"} ${JSON.stringify(results.deprecate.reasons ?? "").slice(0, 120)}`);

console.log("\nRESULTS:", JSON.stringify(results, null, 1));
