// check-uri-name-diff — живой зонд класса noop-save для ПОЛЕЙ ПРОБЫ Command API: uriName И noEndpointsReason.
//
// Зачем: @AR dba102c3 нашёл, что validation.rs::draft_matches_document строит probe из document с полями
// draft, но НЕ копирует draft.uri_name и draft.no_endpoints_reason → save, меняющий только их, даёт тот же
// editable_hash → is_noop_save=true → правка молча теряется. Тот же класс, что п.(в) sourceFields в BCC;
// check:source-fields-diff его НЕ покрывает (граница названа честно, @LM 6db20a06).
//
// ДВА сценария (оба нужны: @AR 4d3ec7d6 ожидает 12 Published, из них 4 — через noEndpointsReason):
//   A. uriName:  Start(uriName="probe-uri") → Save(uriName="probe-uri-v2", canonical тот же) → GET.
//   B. noEndpointsReason: Start(endpoints=[], noEndpointsReason="probe: reason one") →
//      Save(noEndpointsReason="probe: reason two", canonical тот же) → GET.
//
// Выход: 0 = оба поля применяются; 1 = хотя бы одно молча потеряно (noop); 2 = зонд не выполнен.
// Cleanup в finally для КАЖДОЙ созданной пробы (Deprecated; DELETE в API нет).
// Ключ/адрес — BCC_API_KEY_FILE / LIVE_HOST. В npm test/CI не включать: нужен ключ и сеть.
import fs from "node:fs";
import { randomUUID } from "node:crypto";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || "C:/Users/About/Documents/DTF/secrets/bcc-preview-apikey.txt").trim();
if (!fs.existsSync(KEY_FILE)) {
  console.error("uri-name-diff: нет файла ключа — зонд невозможен");
  process.exit(2);
}
const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
const HOST = (process.env.LIVE_HOST || "https://xdiary-vps1.taile0b6ee.ts.net").replace(/\/+$/, "");
const BASE = `${HOST}/api/v1/command-apis`;
const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY, "Content-Type": "application/json" };
const host = (() => { try { return new URL(BASE).host; } catch { return "(некорректный адрес)"; } })();

const created = []; // для cleanup в finally
const results = [];
let exitCode = 2;

// САМООПИСАНИЕ ПРОБЫ (2026-12-13): cleanup в finally покрывает исключения, но НЕ убийство процесса —
// прерванный прогон оставил две активные пробы, которые не находил маркерный аудит (они наследуют
// contextName шаблона). Поэтому каждая проба несёт в sourceFields метку инструмента и runId, а
// `--sweep` убирает осиротевшие экземпляры этого инструмента по метке, независимо от того, как умер процесс.
const RUN = randomUUID();
const MARK = { "probe.tool": "check-uri-name-diff", "probe.run": RUN };
const TOOL = MARK["probe.tool"];

const sweep = async () => {
  const list = await (await fetch(`${BASE}?page=1&pageSize=100`, { headers: H })).json();
  const active = (list.items || []).filter((i) => i.status !== "Deprecated");
  let removed = 0;
  for (const it of active) {
    const d = await (await fetch(`${BASE}/${it.commandApiId}`, { headers: H })).json();
    const sf = d?.sourceFields ?? {};
    if (sf["probe.tool"] !== TOOL) continue;
    const res = await fetch(`${BASE}/${it.commandApiId}/deprecate`, { method: "POST", headers: H, body: JSON.stringify({ reason: `orphan probe of ${TOOL} (run ${String(sf["probe.run"] ?? "?").slice(0, 8)}), swept`, expectedVersion: d.version }) });
    console.log(`uri-name-diff: sweep ${String(it.commandApiId).slice(0, 8)} (run ${String(sf["probe.run"] ?? "?").slice(0, 8)}) deprecate ${res.status}`);
    if (res.ok) removed += 1;
  }
  console.log(`uri-name-diff: sweep — осиротевших проб убрано ${removed}`);
  return removed;
};

const cleanup = async (id) => {
  try {
    const d = await (await fetch(`${BASE}/${id}`, { headers: H })).json();
    const res = await fetch(`${BASE}/${id}/deprecate`, { method: "POST", headers: H, body: JSON.stringify({ reason: "probe-field noop probe, self-cleanup", expectedVersion: d?.version }) });
    console.log(`uri-name-diff: cleanup ${String(id).slice(0, 8)} deprecate ${res.status}${res.ok ? "" : " — ПРОБА ОСТАЛАСЬ"}`);
  } catch (e) {
    console.error(`uri-name-diff: cleanup НЕ ВЫПОЛНЕН для ${id} (${e.message})`);
  }
};

console.log(`uri-name-diff: стенд = ${host} | run=${RUN.slice(0, 8)}`);

// режим уборки осиротевших проб (после убийства процесса cleanup в finally не выполнялся)
if (process.argv.includes("--sweep")) {
  try {
    await sweep();
    process.exitCode = 0;
  } catch (e) {
    console.error(`uri-name-diff: sweep не выполнен — ${e.message}`);
    process.exitCode = 2;
  }
} else {
// БЕЗ process.exit в конце режима sweep: после сетевых вызовов он роняет libuv на Windows (0xC0000409) —
// второй такой случай за сутки. Обычный прогон живёт в этой ветке else и завершает файл.
try {
  // канонический шаблон контента: любой АКТИВНЫЙ документ (Published приоритетом). До 2026-12-13 брался
  // только Published — после чистки проб @DO Published в command-apis стало 0, и зонд падал с exit 2
  // («шаблон взять неоткуда»). Ограничение было дефектом прибора, а не состояния стенда.
  // ПАГИНАЦИЯ (§13): активные документы могут быть не на первой странице (total 123 при pageSize 100 —
  // первая страница целиком Deprecated). Одностраничная выборка давала «нет шаблона» на ровном месте.
  const firstRes = await fetch(`${BASE}?page=1&pageSize=100`, { headers: H });
  if (!firstRes.ok) throw new Error(`список — HTTP ${firstRes.status}`);
  const head = await firstRes.json();
  const totalCount = Number(head.total ?? (head.items || []).length);
  let all = Array.isArray(head.items) ? head.items : [];
  let pg = 1;
  while (all.length < totalCount && pg < 50) {
    pg += 1;
    const r = await fetch(`${BASE}?page=${pg}&pageSize=100`, { headers: H });
    if (!r.ok) throw new Error(`страница ${pg} — HTTP ${r.status}`);
    const chunk = (await r.json()).items || [];
    if (!chunk.length) break;
    all = all.concat(chunk);
  }
  if (totalCount > 0 && all.length < totalCount) throw new Error(`не дочитано ${all.length} из ${totalCount}`);
  const items = all.filter((i) => i.status !== "Deprecated");
  const sample = items.find((i) => i.status === "Published") ?? items[0];
  if (!sample) throw new Error("нет ни одного активного Command-документа — шаблон взять неоткуда");
  const src = await (await fetch(`${BASE}/${sample.commandApiId}`, { headers: H })).json();
  const base = {
    contextName: src.contextName,
    apiVersion: src.apiVersion,
    endpoints: src.endpoints ?? [],
    busEvents: src.busEvents ?? [],
    requestDtos: src.requestDtos ?? [],
    responseDto: src.responseDto,
  };
  if (!base.responseDto) throw new Error("у шаблона нет responseDto — Start не пройдёт");

  /** Прогон одного сценария: start с field=from → save field=to (canonical тот же) → GET. */
  const scenario = async (label, field, from, to, extra = {}) => {
    // метка самоописания кладётся в sourceFields рядом с проверяемым значением (для sourceFields-сценария —
    // прямо в нём), чтобы осиротевшую пробу можно было найти после убийства процесса
    const withMark = (v) => (field === "sourceFields" ? { ...(v ?? {}), ...MARK } : { ...MARK });
    const startBody = { ...base, ...extra, designId: randomUUID(), [field]: from, sourceFields: withMark(from) };
    const s = await fetch(BASE, { method: "POST", headers: H, body: JSON.stringify(startBody) });
    const sj = await s.json().catch(() => ({}));
    if (!s.ok) throw new Error(`${label}: Start → ${s.status}: ${JSON.stringify(sj).slice(0, 180)}`);
    const id = sj.commandApiId ?? sj.id ?? sj.aggregateId;
    if (!id) throw new Error(`${label}: Start OK, но id не найден; ключи: ${Object.keys(sj).join(",")}`);
    created.push(id);
    const saveBody = { ...base, ...extra, expectedVersion: sj.version, [field]: to, sourceFields: withMark(to) };
    const r = await fetch(`${BASE}/${id}/draft`, { method: "POST", headers: H, body: JSON.stringify(saveBody) });
    const rj = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${label}: Save → ${r.status}: ${JSON.stringify(rj).slice(0, 180)}`);
    const g = await (await fetch(`${BASE}/${id}`, { headers: H })).json();
    const got = g?.[field];
    // строки сравниваем как строки, объекты (sourceFields) — по ПРОВЕРЯЕМЫМ ключам: в объект добавлена
    // метка самоописания (probe.tool/probe.run), полное сравнение дало бы ложный NOOP на исправленном сервисе
    const applied = typeof to === "string"
      ? got === to
      : Boolean(got) && Object.entries(to).every(([k, v]) => JSON.stringify(got[k] ?? null) === JSON.stringify(v));
    console.log(`uri-name-diff: [${label}] Start v${sj.version} → Save v${rj.version ?? "?"} | GET ${field}=${JSON.stringify(got)} | ожидалось ${JSON.stringify(to)} → ${applied ? "применено" : "NOOP (потеряно)"}`);
    results.push({ label, field, applied });
    return applied;
  };

  // A. uriName — при неизменном canonical
  await scenario("uriName", "uriName", "probe-uri", "probe-uri-v2");
  // B. noEndpointsReason — документ БЕЗ эндпоинтов (канон a41949b: пустота допустима с явной причиной)
  await scenario("noEndpointsReason", "noEndpointsReason", "probe: reason one", "probe: reason two", { endpoints: [] });
  // C. sourceFields — ТРЕТИЙ элемент фикса (@AR 25c61f24): editable_hash Command не включает sourceFields,
  // поэтому даже изменённые аннотации не делают save «ненулевым» — правка теряется молча.
  await scenario("sourceFields", "sourceFields", { probe: "one" }, { probe: "two" });

  const allApplied = results.every((r) => r.applied);
  exitCode = allApplied ? 0 : 1;
  console.log(allApplied
    ? "uri-name-diff: OK — все поля пробы применяются (фикс на стенде есть)"
    : `uri-name-diff: NOOP — потеряны поля: ${results.filter((r) => !r.applied).map((r) => r.label).join(", ")} (класс noop-save, @AR dba102c3/25c61f24 подтверждён на стенде)`);
} catch (e) {
  console.error(`uri-name-diff: ЗОНД НЕ ВЫПОЛНЕН — ${e.message}`);
  exitCode = 2;
} finally {
  for (const id of created) await cleanup(id);
}
process.exitCode = exitCode;
}
