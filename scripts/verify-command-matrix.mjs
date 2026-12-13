// verify-command-matrix — сверка МАТРИЦЫ миграции Command API с предсказанием @AR 4d3ec7d6/25c61f24.
// Предсказание (до прогона): 8 контекстов с реальными URI (uriName из префикса) + 4 пустые оболочки
// с noEndpointsReason → 12 Published / 0 Draft среди 16 мигрированных; Agents/Access-Control — Draft по манифесту.
//
// Инструмент НЕ решает, «правильно ли» — он показывает ФАКТ по каждому контексту (status, version, uriName,
// noEndpointsReason, endpoints) и сравнивает итоги с ожиданием. Так сверка идёт по телам, а не по отчёту.
//
// Выход: 0 = факт совпал с ожиданием; 1 = расхождение (печатается, где именно); 2 = не удалось получить данные.
// Ожидание переопределяемо: EXPECT_PUBLISHED (12), EXPECT_DRAFT (0). Ключ/адрес — BCC_API_KEY_FILE / LIVE_HOST.
// В npm test/CI не включать: нужен ключ и сеть.
import fs from "node:fs";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || "C:/Users/About/Documents/DTF/secrets/bcc-preview-apikey.txt").trim();
if (!fs.existsSync(KEY_FILE)) { console.error("command-matrix: нет файла ключа"); process.exit(2); }
const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
const HOST = (process.env.LIVE_HOST || "https://xdiary-vps1.taile0b6ee.ts.net").replace(/\/+$/, "");
const BASE = `${HOST}/api/v1/command-apis`;
const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY };
const EXPECT_PUBLISHED = Number(process.env.EXPECT_PUBLISHED ?? 12);
const EXPECT_DRAFT = Number(process.env.EXPECT_DRAFT ?? 0);
const MANIFEST_DRAFT = ["Agents", "Access-Control", "Access Control"];

// ТОЧНЫЕ ОЖИДАНИЯ ИЗ ДАННЫХ, а не из имён (2026-12-13): identity-map (@DO подсказал путь, @AR использует его
// же в verify_matrix.py) даёт пары sourceRef→designId, поэтому «мигрированные контексты» определяются по
// designId, а не эвристикой по имени документа. Без карты — прежняя эвристика с явной пометкой в выводе.
const IDENTITY_MAP = process.env.IDENTITY_MAP_JSON || "C:/Users/About/Documents/DTF/DigiTFactory.AggregateDesignCanvas/canon/migration/identity-map.json";
let identity = null;
if (fs.existsSync(IDENTITY_MAP)) {
  try {
    const raw = JSON.parse(fs.readFileSync(IDENTITY_MAP, "utf8"));
    const rows = raw.identities ?? [];
    identity = new Map(rows.map((r) => [String(r.designId), String(r.sourceRef ?? "").split("/").pop() || String(r.aggregateKey ?? "")]));
    console.log(`command-matrix: identity-map загружен — ${identity.size} контекстов (${IDENTITY_MAP.split("/").pop()})`);
  } catch (e) {
    console.log(`command-matrix: identity-map не прочитан (${e.message}) — работаю на эвристике по именам`);
  }
} else {
  console.log("command-matrix: identity-map не найден — работаю на эвристике по именам (это менее точно)");
}

const host = (() => { try { return new URL(BASE).host; } catch { return "(?)"; } })();
console.log(`command-matrix: стенд = ${host} | ожидание @AR: ${EXPECT_PUBLISHED} Published / ${EXPECT_DRAFT} Draft среди мигрированных`);

let list;
try {
  // pageSize ограничен сервисом (200 → 400, лимит 100) — берём 100 и ДОЧИТЫВАЕМ страницы до total.
  // Ошибку статуса проверяем явно: без этого 400 молча давал «0 документов» (поймано на себе 2026-12-13).
  const first = await fetch(`${BASE}?page=1&pageSize=100`, { headers: H });
  if (!first.ok) {
    const body = await first.text().catch(() => "");
    console.error(`command-matrix: список — HTTP ${first.status}: ${body.slice(0, 160)}`);
    process.exit(2);
  }
  list = await first.json();
  const total = Number(list.total ?? (list.items || []).length);
  let items = Array.isArray(list.items) ? list.items : [];
  let page = 1;
  while (items.length < total && page < 50) {
    page += 1;
    const r = await fetch(`${BASE}?page=${page}&pageSize=100`, { headers: H });
    if (!r.ok) { console.error(`command-matrix: страница ${page} — HTTP ${r.status}`); process.exit(2); }
    const chunk = (await r.json()).items || [];
    if (!chunk.length) break;
    items = items.concat(chunk);
  }
  list = { ...list, items };
} catch (e) {
  console.error(`command-matrix: не удалось получить список — ${e.message}`);
  process.exit(2);
}
const items = (list.items || []).filter((i) => i.status !== "Deprecated");
const docs = [];
for (const m of items) {
  const d = await (await fetch(`${BASE}/${m.commandApiId}`, { headers: H })).json();
  const inMap = identity ? identity.has(String(m.designId)) : null;
  const mapName = inMap ? identity.get(String(m.designId)) : null;
  docs.push({
    name: m.contextName,
    status: d.status,
    version: d.version,
    uriName: d.uriName ?? null,
    reason: d.noEndpointsReason ?? null,
    endpoints: (d.endpoints || []).length,
    // КАТЕГОРИЯ: (a) мигрированный контекст (designId есть в identity-map, не манифест), (b) манифест-Draft,
    // (c) вне identity-map — это либо проба, либо неучтённый документ: показываем отдельно, не смешиваем.
    inMap,
    mapName,
    byManifest: MANIFEST_DRAFT.some((x) => String(m.contextName ?? "").includes(x)) || MANIFEST_DRAFT.some((x) => String(mapName ?? "").includes(x)),
  });
}
docs.sort((a, b) => a.status.localeCompare(b.status) || String(a.name).localeCompare(String(b.name), "ru"));

const pad = (s, n) => String(s ?? "").padEnd(n);
console.log("\n" + pad("контекст", 40) + pad("статус", 11) + pad("v", 4) + pad("uriName", 20) + pad("noEndpointsReason", 26) + "ep");
for (const d of docs) {
  console.log(pad(d.name, 40) + pad(d.status, 11) + pad(d.version, 4) + pad(d.uriName ?? "—", 20) + pad(d.reason ? d.reason.slice(0, 24) : "—", 26) + d.endpoints);
}

const migrated = docs.filter((d) => !d.byManifest && (identity ? d.inMap === true : true));
const outsideMap = docs.filter((d) => identity && d.inMap === false && !d.byManifest);
const published = migrated.filter((d) => d.status === "Published").length;
const drafts = migrated.filter((d) => d.status !== "Published");
console.log(`\nИТОГ фактический: мигрированных ${migrated.length} → Published ${published} / Draft ${drafts.length}`);
console.log(`     ожидание @AR : Published ${EXPECT_PUBLISHED} / Draft ${EXPECT_DRAFT}`);
if (drafts.length) console.log(`     Draft среди мигрированных: ${drafts.map((d) => d.name).join(", ")}`);
// Отдельно: активные документы, чей designId НЕ из identity-map. Это не «мигрированные» и не «манифест» —
// либо проба, либо неучтённый документ. Блок печатается ВСЕГДА (в т.ч. с нулём): @DO 645ac92d просил
// одинаковую форму у обеих матриц, чтобы сведение таблиц было механическим.
console.log(`ВНЕ identity-map: ${outsideMap.length}`);
for (const d of outsideMap) console.log(`  • ${String(d.name).slice(0, 40)} ${d.status} v${d.version} ep=${d.endpoints}`);
// Сводка в форме @DO: «Published=N Draft=M» + «всего документов в command-apis=K» (K включает Deprecated).
console.log(`СВОДКА: Published=${published} Draft=${drafts.length} | всего документов в command-apis=${list.total}`);
const ok = published >= EXPECT_PUBLISHED && drafts.length <= EXPECT_DRAFT;
console.log(ok ? "command-matrix: ФАКТ СОВПАЛ С ОЖИДАНИЕМ" : "command-matrix: РАСХОЖДЕНИЕ С ОЖИДАНИЕМ (см. таблицу)");
process.exit(ok ? 0 : 1);
