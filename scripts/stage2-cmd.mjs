#!/usr/bin/env node
/**
 * FE-003 этап 2: живой roundtrip Command API через Gravitee по §8 0-test-acceptance.md.
 *   Start → Load → SaveDraft → повторный Save → no-op → stale(409) → retry(correlation) → Publish → Revise → Deprecate
 *
 * Запуск (ключ вне репозитория, не печатается):
 *   BCC_BASE_URL=https://<host>/api/v1/command-apis \
 *   BCC_API_KEY_FILE=<путь к файлу с ключом> node scripts/stage2-cmd.mjs
 *
 * Тело — строго по DTO (command-api-internal-contracts/src/dto.rs), НЕ по текущей спеке Gravitee:
 * до переимпорта после 4-го mrd:-SHA она старая (@AR 5e9e5692). Канон версии (@AR 6291201f):
 * apiVersion — идентичность в Start/SaveDraft и в ответе; version — integer, только в ответе;
 * expectedVersion — в командах изменения. Identity: designId + apiVersion.
 */
import fs from "node:fs";
import crypto from "node:crypto";

const BASE = (process.env.BCC_BASE_URL || "").trim().replace(/\/+$/, "");
if (!BASE) {
  console.error("Нужен BCC_BASE_URL — публичный Base URL края command-apis, например https://<host>/api/v1/command-apis");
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
const PROBE = (() => { try { return resolveProbeWrite("stage2-cmd"); } catch (e) { failProbe(e); } })();
const designId = PROBE.designId;
const apiVersion = "1.0.0";

/**
 * Canonical responseDto — ТОЛЬКО для проверки сервиса (BCC_FULL_RESPONSE=1).
 * Клиент DMA canonical не выдумывает (@AR: свободный текст → sourceResponseDto, canonical подтверждает человек);
 * здесь он нужен, чтобы пройти Publish и проверить Revise на живом сервисе.
 */
const FULL_RESPONSE = process.env.BCC_FULL_RESPONSE === "1";
// Канон (@AR e485458a, 3-command-api §3): responseDto — ФИКСИРОВАННЫЙ шаблон, литералы дословно.
// reasons — строка-литерал "string[]", НЕ массив и НЕ пустая строка (проверено на живом сервисе).
const canonicalResponse = {
  aggregateId: "Guid",
  version: "long",
  result: "Success",
  reasons: "string[]",
  isSuccess: true,
};

/**
 * Документ по DTO: apiVersion — идентичность; коллекции всегда отправляются (пустыми, если нет данных).
 * Правила валидации Publish (вскрыты живым прогоном, на стендах не документированы):
 *  - responseDto — ФИКСИРОВАННЫЙ шаблон, reasons — строка-литерал "string[]" (@AR e485458a);
 *  - uri эндпоинта = `/api/v1/<contextName>` или `/api/v1/<contextName>/{id}/{action}`;
 *  - contextName БЕЗ пробелов: с пробелами сопоставление uri не проходит (сообщение об ошибке
 *    показывает ожидание с литеральными брекетами `[/{id}/{action}]`, что вводит в заблуждение).
 */
function content(over = {}) {
  const ctx = over.contextName ?? "FE003probe";
  return {
    contextName: ctx,
    apiVersion,
    endpoints: [{ method: "POST", uri: `/api/v1/${ctx}`, command: "CreateProbe", requestDto: "CreateProbeRequest", state: "New" }],
    busEvents: [{ event: "ProbeCreated", command: "CreateProbe", source: "ProbeService" }],
    requestDtos: [{ name: "CreateProbeRequest", fields: [] }],
    ...(FULL_RESPONSE ? { responseDto: canonicalResponse } : {}),
    ...over,
  };
}

const results = {};
const idOf = (j) => j?.commandApiId ?? j?.id;

// 1. Start
let r = await call("POST", "", { designId, ...content() });
const id = idOf(r.json);
results.start = { status: r.status, id, apiVersion: r.json?.apiVersion, version: r.json?.version, status_: r.json?.status };
log(`1 Start: HTTP ${r.status} id=${id ?? "—"} apiVersion=${r.json?.apiVersion ?? "—"} version=${r.json?.version ?? "—"} status=${r.json?.status ?? "—"}`);
if (!id) {
  if (r.status === 404 || r.status === 405) {
    log(`СТОП: write-маршрут Command закрыт (POST → ${r.status}).`);
    process.exit(3);
  }
  log(`СТОП: Start не вернул идентификатор: ${r.text.slice(0, 400)}`);
  process.exit(1);
}

// 2. Load
r = await call("GET", `/${encodeURIComponent(id)}`);
const loaded = r.json;
results.load = { status: r.status, contextName: loaded?.contextName, apiVersion: loaded?.apiVersion, version: loaded?.version, status_: loaded?.status, endpoints: loaded?.endpoints?.length, busEvents: loaded?.busEvents?.length, requestDtos: loaded?.requestDtos?.length, hasSourceResponseDto: Boolean(loaded?.sourceResponseDto) };
log(`2 Load: HTTP ${r.status} contextName="${loaded?.contextName}" apiVersion=${loaded?.apiVersion} v${loaded?.version} endpoints=${loaded?.endpoints?.length} busEvents=${loaded?.busEvents?.length} requestDtos=${loaded?.requestDtos?.length} sourceResponseDto=${results.load.hasSourceResponseDto}`);

// 3. SaveDraft
let v = loaded?.version ?? 1;
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...content({ contextName: "FE003probe-save1" }) });
results.save1 = { status: r.status, version: r.json?.version };
log(`3 SaveDraft(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version ?? "—"}`);
v = r.json?.version ?? v;

// 4. Повторный Save — тот же документ
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...content({ contextName: "FE003probe-save2" }) });
const sameDoc = idOf(r.json) === id;
results.save2 = { status: r.status, version: r.json?.version, sameDocument: sameDoc };
log(`4 SaveDraft повторный(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version ?? "—"} тот же документ=${sameDoc}`);
v = r.json?.version ?? v;

// 5. No-op
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: v, ...content({ contextName: "FE003probe-save2" }) });
results.noop = { status: r.status, before: v, after: r.json?.version };
log(`5 No-op(expectedVersion=${v}): HTTP ${r.status} version=${r.json?.version ?? "—"} (не должна вырасти)`);

// 6. Stale
r = await call("POST", `/${encodeURIComponent(id)}/draft`, { expectedVersion: 1, ...content({ contextName: "FE003probe-stale" }) });
results.stale = { status: r.status, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`6 Stale(expectedVersion=1 при ${v}): HTTP ${r.status} ${JSON.stringify(results.stale.reasons ?? "").slice(0, 140)}`);

// 7. Retry с тем же X-Correlation-Id
const corr = crypto.randomUUID();
const body7 = { expectedVersion: v, ...content({ contextName: "FE003probe-corr" }) };
const r7a = await call("POST", `/${encodeURIComponent(id)}/draft`, body7, { "X-Correlation-Id": corr });
const r7b = await call("POST", `/${encodeURIComponent(id)}/draft`, body7, { "X-Correlation-Id": corr });
results.corr = { first: r7a.status, second: r7b.status, v1: r7a.json?.version, v2: r7b.json?.version, same: r7a.json?.version === r7b.json?.version };
log(`7 Retry(correlation): HTTP ${r7a.status}/${r7b.status} version ${r7a.json?.version}/${r7b.json?.version} не дублирует=${results.corr.same}`);
v = r7b.json?.version ?? v;

// 8. Publish (Command требует canonical responseDto — если не заполнен, будут причины: печатаем)
r = await call("POST", `/${encodeURIComponent(id)}/publish`, { expectedVersion: v });
results.publish = { status: r.status, status_: r.json?.status, version: r.json?.version, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`8 Publish(expectedVersion=${v}): HTTP ${r.status} status=${r.json?.status ?? "—"} ${JSON.stringify(results.publish.reasons ?? "").slice(0, 220)}`);
let vP = r.json?.version ?? v;

// 9. Revise
r = await call("POST", `/${encodeURIComponent(id)}/revise`, { expectedVersion: vP });
results.revise = { status: r.status, status_: r.json?.status, version: r.json?.version, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`9 Revise(expectedVersion=${vP}): HTTP ${r.status} status=${r.json?.status ?? "—"} ${JSON.stringify(results.revise.reasons ?? "").slice(0, 140)}`);
let vR = r.json?.version ?? vP;

// 10. Deprecate
r = await call("POST", `/${encodeURIComponent(id)}/deprecate`, { expectedVersion: vR, reason: "Проверка этапа 2 FE-003 завершена" });
results.deprecate = { status: r.status, status_: r.json?.status, version: r.json?.version, reasons: r.json?.reasons ?? r.json?.error ?? null };
log(`10 Deprecate(expectedVersion=${vR}): HTTP ${r.status} status=${r.json?.status ?? "—"} ${JSON.stringify(results.deprecate.reasons ?? "").slice(0, 140)}`);

console.log("\nRESULTS:", JSON.stringify(results, null, 1));
