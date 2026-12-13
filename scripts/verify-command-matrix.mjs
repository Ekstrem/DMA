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
  docs.push({
    name: m.contextName,
    status: d.status,
    version: d.version,
    uriName: d.uriName ?? null,
    reason: d.noEndpointsReason ?? null,
    endpoints: (d.endpoints || []).length,
    byManifest: MANIFEST_DRAFT.some((x) => String(m.contextName).includes(x)),
  });
}
docs.sort((a, b) => a.status.localeCompare(b.status) || a.name.localeCompare(b.name, "ru"));

const pad = (s, n) => String(s ?? "").padEnd(n);
console.log("\n" + pad("контекст", 40) + pad("статус", 11) + pad("v", 4) + pad("uriName", 20) + pad("noEndpointsReason", 26) + "ep");
for (const d of docs) {
  console.log(pad(d.name, 40) + pad(d.status, 11) + pad(d.version, 4) + pad(d.uriName ?? "—", 20) + pad(d.reason ? d.reason.slice(0, 24) : "—", 26) + d.endpoints);
}

const migrated = docs.filter((d) => !d.byManifest);
const published = migrated.filter((d) => d.status === "Published").length;
const drafts = migrated.filter((d) => d.status !== "Published");
console.log(`\nИТОГ фактический: мигрированных ${migrated.length} → Published ${published} / Draft ${drafts.length}`);
console.log(`     ожидание @AR : Published ${EXPECT_PUBLISHED} / Draft ${EXPECT_DRAFT}`);
if (drafts.length) console.log(`     Draft среди мигрированных: ${drafts.map((d) => d.name).join(", ")}`);
const ok = published >= EXPECT_PUBLISHED && drafts.length <= EXPECT_DRAFT;
console.log(ok ? "command-matrix: ФАКТ СОВПАЛ С ОЖИДАНИЕМ" : "command-matrix: РАСХОЖДЕНИЕ С ОЖИДАНИЕМ (см. таблицу)");
process.exit(ok ? 0 : 1);
