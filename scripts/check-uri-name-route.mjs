// check-uri-name-route — живой Publish-зонд маршрута uriName (последний критерий FE-023).
//
// Критерий @AR (f325220/FE-023): предпросмотр маршрута в форме должен СОВПАДАТЬ с тем, что реально
// требует сервис. Предпросмотр проверен юнит-тестами (previewRoutes), но совпадение с сервисом — только
// живым Publish: публикуем пробу с uriName=<slug> и смотрим, какой маршрут сервис объявил (GET /openapi).
//
// Метод: канонический шаблон из активного Command-документа → Start на СВОЁМ uuid4 designId с
// uriName="probe-route" и одним эндпоинтом → Publish → GET /{id}/openapi → ищем путь /api/v1/probe-route.
// Выход: 0 = Publish прошёл и маршрут содержит slug; 1 = маршрут/slug не применился (дефект); 2 = не выполнить.
// Cleanup в finally: проба уводится в Deprecated. В npm test/CI не включать.
import fs from "node:fs";
import { randomUUID } from "node:crypto";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || "C:/Users/About/Documents/DTF/secrets/bcc-preview-apikey.txt").trim();
if (!fs.existsSync(KEY_FILE)) { console.error("uri-name-route: нет файла ключа"); process.exit(2); }
const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
const HOST = (process.env.LIVE_HOST || "https://xdiary-vps1.taile0b6ee.ts.net").replace(/\/+$/, "");
const BASE = `${HOST}/api/v1/command-apis`;
const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY, "Content-Type": "application/json" };
const SLUG = process.env.PROBE_SLUG || "probe-route";
console.log(`uri-name-route: стенд = ${new URL(BASE).host} | slug=${SLUG}`);

const TOOL = "check-uri-name-route";

/** Все записи реестра с дочитыванием страниц (§13): меньше total → отказ, а не «посчитал что вижу». */
async function pageAll(base) {
  const first = await fetch(`${base}?page=1&pageSize=100`, { headers: H });
  if (!first.ok) throw new Error(`список — HTTP ${first.status}`);
  const head = await first.json();
  const total = Number(head.total ?? (head.items || []).length);
  let items = Array.isArray(head.items) ? head.items : [];
  let page = 1;
  while (items.length < total && page < 50) {
    page += 1;
    const r = await fetch(`${base}?page=${page}&pageSize=100`, { headers: H });
    if (!r.ok) throw new Error(`страница ${page} — HTTP ${r.status}`);
    const chunk = (await r.json()).items || [];
    if (!chunk.length) break;
    items = items.concat(chunk);
  }
  if (total > 0 && items.length < total) throw new Error(`не дочитано ${items.length} из ${total}`);
  return items;
}

/**
 * Уборка осиротевших проб ЭТОГО инструмента (метка probe.tool в sourceFields).
 * Зачем: cleanup в finally не спасает, если процесс УБИТ извне — например `… | Select-Object -First N`
 * в PowerShell обрывает конвейер и убивает дочерний процесс до finally (проверено 2026-12-13: проба
 * `probe-route` осталась Published и всплыла в матрице как «ВНЕ identity-map»).
 */
async function sweep() {
  const items = await pageAll(BASE);
  let removed = 0;
  for (const it of items.filter((i) => i.status !== "Deprecated")) {
    const d = await (await fetch(`${BASE}/${it.commandApiId}`, { headers: H })).json();
    if (String(d?.sourceFields?.["probe.tool"] ?? "") !== TOOL) continue;
    const r = await fetch(`${BASE}/${it.commandApiId}/deprecate`, { method: "POST", headers: H, body: JSON.stringify({ reason: `orphan probe of ${TOOL}, swept`, expectedVersion: d.version }) });
    console.log(`uri-name-route: sweep ${String(it.commandApiId).slice(0, 8)} (${d.status} v${d.version}) deprecate ${r.status}`);
    if (r.ok) removed += 1;
  }
  console.log(`uri-name-route: sweep — осиротевших проб убрано ${removed}`);
}

if (process.argv.includes("--sweep")) {
  try {
    await sweep();
    process.exitCode = 0;
  } catch (e) {
    console.error(`uri-name-route: sweep не выполнен — ${e.message}`);
    process.exitCode = 2;
  }
  // дальше не идём: режим уборки завершён (без process.exit — после сети он роняет libuv)
} else {

let id = null;
let exitCode = 2;
try {
  // ПАГИНАЦИЯ (§13): список Command давно больше одной страницы (total 123 при pageSize 100), и активные
  // документы могут лежать на второй. Первая версия читала только page=1 и падала «шаблон не собрать» —
  // это ровно тот дефект, который мы втроём ловили весь день, теперь поймал меня через мой же preflight.
  const list = await pageAll(`${BASE}`);
  // шаблон должен иметь эндпоинт с командой и объявленный Request DTO: иначе Start/Publish отклонит
  // (поймано на себе дважды: «unknown Request DTO» и «missing field command»)
  const candidates = (list || []).filter((i) => i.status !== "Deprecated");
  let src = null;
  for (const c of candidates) {
    const d = await (await fetch(`${BASE}/${c.commandApiId}`, { headers: H })).json();
    if ((d.requestDtos ?? []).some((r) => r?.name) && (d.endpoints ?? []).some((e) => e?.command)) { src = d; break; }
  }
  if (!src) throw new Error("нет активного документа с командой в эндпоинте и объявленным Request DTO — шаблон не собрать");
  const dtoName = (src.requestDtos ?? []).find((r) => r?.name).name;
  const cmdName = (src.endpoints ?? []).find((e) => e?.command).command;
  const content = {
    contextName: src.contextName,
    apiVersion: src.apiVersion,
    endpoints: [{ method: "POST", uri: `/api/v1/${SLUG}`, command: cmdName, requestDto: dtoName, state: "New" }],
    busEvents: [],
    requestDtos: src.requestDtos ?? [],
    responseDto: src.responseDto,
    sourceFields: { "probe.tool": "check-uri-name-route" },
  };

  const s = await fetch(BASE, { method: "POST", headers: H, body: JSON.stringify({ ...content, designId: randomUUID(), uriName: SLUG }) });
  const sj = await s.json().catch(() => ({}));
  if (!s.ok) throw new Error(`Start → ${s.status}: ${JSON.stringify(sj).slice(0, 180)}`);
  id = sj.commandApiId ?? sj.id ?? sj.aggregateId;
  console.log(`uri-name-route: Start ${s.status} v${sj.version} id=${String(id).slice(0, 8)}`);

  const pub = await fetch(`${BASE}/${id}/publish`, { method: "POST", headers: H, body: JSON.stringify({ expectedVersion: sj.version }) });
  const pj = await pub.json().catch(() => ({}));
  console.log(`uri-name-route: Publish ${pub.status} status=${pj.status ?? "?"} reasons=${JSON.stringify(pj.reasons ?? []).slice(0, 120)}`);

  const doc = await (await fetch(`${BASE}/${id}`, { headers: H })).json();
  console.log(`uri-name-route: readback uriName=${JSON.stringify(doc.uriName ?? null)} | endpoints=${(doc.endpoints ?? []).map((e) => e.uri).join(",")}`);

  const spec = await fetch(`${BASE}/${id}/openapi`, { headers: H });
  const specText = await spec.text();
  let paths = [];
  try { paths = Object.keys(JSON.parse(specText).paths ?? {}); } catch { /* не JSON — оставим пусто */ }
  const hasSlug = paths.some((p) => p.includes(`/${SLUG}`));
  console.log(`uri-name-route: openapi ${spec.status} | путей ${paths.length} | содержит «/${SLUG}»: ${hasSlug}${paths.length ? ` | ${paths.slice(0, 3).join(", ")}` : ""}`);

  const published = String(doc.status) === "Published";
  exitCode = published && hasSlug ? 0 : 1;
  console.log(exitCode === 0
    ? "uri-name-route: OK — Publish прошёл, маршрут построен по slug (предпросмотр совпал с сервисом)"
    : `uri-name-route: НЕ СОВПАЛО — published=${published}, slug в маршрутах=${hasSlug}`);
} catch (e) {
  console.error(`uri-name-route: ЗОНД НЕ ВЫПОЛНЕН — ${e.message}`);
  exitCode = 2;
} finally {
  if (id) {
    try {
      const d = await (await fetch(`${BASE}/${id}`, { headers: H })).json();
      const r = await fetch(`${BASE}/${id}/deprecate`, { method: "POST", headers: H, body: JSON.stringify({ reason: "uriName route probe, self-cleanup", expectedVersion: d?.version }) });
      console.log(`uri-name-route: cleanup deprecate ${r.status}${r.ok ? "" : " — ПРОБА ОСТАЛАСЬ id=" + id}`);
    } catch (e) {
      console.error(`uri-name-route: cleanup НЕ ВЫПОЛНЕН — id=${id} (${e.message})`);
    }
  }
}
process.exitCode = exitCode;
}
