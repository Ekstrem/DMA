// verify-command-matrix — матрица Command API с ожиданием из ДАННЫХ (identity-map) и отказом считать,
// если список не дочитан. Только GET.
//
// ТРИ УРОВНЯ ЗАЩИТЫ (класс «смотрели не на тот объект», ловился у трёх ролей за сутки):
//  1) пагинация: pageSize ≤ 100 (сервис отвечает 400 на 200), дочитывание страниц до total;
//  2) явная проверка HTTP-статуса: 400 без проверки однажды дал «0 документов» (мой дефект);
//  3) отказ при расхождении: список короче total → exit 2, матрица НЕ считается (@AR 0391318c).
//
// Ожидание: 12 Published / 0 Draft среди мигрированных (identity-map, без Agents/Access-Control).
// Выход: 0 = совпало; 1 = расхождение с ожиданием; 2 = данные недоступны/не дочитаны.
import fs from "node:fs";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || process.env.BCC_API_KEY || "").trim();
if (!KEY_FILE) { console.error("НЕ ПРОВЕРЕНО: BCC_API_KEY_FILE/BCC_API_KEY не задан — ключ берётся только из окружения"); process.exit(2); }
import { resolveHost, failTarget } from "./lib/target.mjs";
const HOST = (() => { try { return resolveHost("LIVE_HOST"); } catch (e) { failTarget(e); } })();;
const BASE = `${HOST}/api/v1/command-apis`;
const KNOWN_HOST = (() => { try { return new URL(BASE).host; } catch { return "(?)"; } })();
const EXPECT_PUBLISHED = Number(process.env.EXPECT_PUBLISHED ?? 12);
const EXPECT_DRAFT = Number(process.env.EXPECT_DRAFT ?? 0);
const MANIFEST_DRAFT = ["Agents", "Access-Control", "Access Control"];
const IDENTITY_MAP = process.env.IDENTITY_MAP_JSON || "C:/Users/About/Documents/DTF/DigiTFactory.AggregateDesignCanvas/canon/migration/identity-map.json";

const pad = (v, n) => String(v ?? "").padEnd(n);

async function main() {
  if (!fs.existsSync(KEY_FILE)) {
    console.error("command-matrix: нет файла ключа — матрица не считается");
    return 2;
  }
  const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
  const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY };
  console.log(`command-matrix: стенд = ${KNOWN_HOST} | ожидание @AR: ${EXPECT_PUBLISHED} Published / ${EXPECT_DRAFT} Draft среди мигрированных`);

  // identity-map: категории определяются по designId, а не эвристикой по имени
  let identity = null;
  if (fs.existsSync(IDENTITY_MAP)) {
    try {
      const rows = JSON.parse(fs.readFileSync(IDENTITY_MAP, "utf8")).identities ?? [];
      identity = new Map(rows.map((r) => [String(r.designId), String(r.sourceRef ?? "").split("/").pop() || String(r.aggregateKey ?? "")]));
      console.log(`command-matrix: identity-map загружен — ${identity.size} контекстов (${IDENTITY_MAP.split("/").pop()})`);
    } catch (e) {
      console.log(`command-matrix: identity-map не прочитан (${e.message}) — работаю на эвристике по именам`);
    }
  } else {
    console.log("command-matrix: identity-map не найден — работаю на эвристике по именам (менее точно)");
  }

  // 1+2: список с пагинацией и проверкой статусов
  const first = await fetch(`${BASE}?page=1&pageSize=100`, { headers: H });
  if (!first.ok) {
    console.error(`command-matrix: список — HTTP ${first.status}: ${(await first.text().catch(() => "")).slice(0, 160)}`);
    return 2;
  }
  const head = await first.json();
  const total = Number(head.total ?? (head.items || []).length);
  let items = Array.isArray(head.items) ? head.items : [];
  let page = 1;
  while (items.length < total && page < 50) {
    page += 1;
    const r = await fetch(`${BASE}?page=${page}&pageSize=100`, { headers: H });
    if (!r.ok) {
      console.error(`command-matrix: страница ${page} — HTTP ${r.status}`);
      return 2;
    }
    const chunk = (await r.json()).items || [];
    if (!chunk.length) break;
    items = items.concat(chunk);
  }
  // 3: отказ при недосмотре — иначе матрица тихо считает по огрызку
  if (total > 0 && items.length < total) {
    console.error(`command-matrix: НЕ ДОЧИТАНО — получено ${items.length} из ${total}; матрица не считается`);
    return 2;
  }

  const active = items.filter((i) => i.status !== "Deprecated");
  const docs = [];
  for (const m of active) {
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
      inMap,
      mapName,
      byManifest: MANIFEST_DRAFT.some((x) => String(m.contextName ?? "").includes(x)) || MANIFEST_DRAFT.some((x) => String(mapName ?? "").includes(x)),
    });
  }
  docs.sort((a, b) => String(a.status).localeCompare(String(b.status)) || String(a.name).localeCompare(String(b.name), "ru"));

  console.log("\n" + pad("контекст", 40) + pad("статус", 11) + pad("v", 4) + pad("uriName", 20) + pad("noEndpointsReason", 26) + "ep");
  for (const d of docs) {
    console.log(pad(String(d.name).slice(0, 38), 40) + pad(d.status, 11) + pad(d.version, 4) + pad(d.uriName ?? "—", 20) + pad(d.reason ? String(d.reason).slice(0, 24) : "—", 26) + d.endpoints);
  }

  const migrated = docs.filter((d) => !d.byManifest && (identity ? d.inMap === true : true));
  const outsideMap = docs.filter((d) => identity && d.inMap === false && !d.byManifest);
  const published = migrated.filter((d) => d.status === "Published").length;
  const drafts = migrated.filter((d) => d.status !== "Published");
  console.log(`\nИТОГ фактический: мигрированных ${migrated.length} → Published ${published} / Draft ${drafts.length}`);
  console.log(`     ожидание @AR : Published ${EXPECT_PUBLISHED} / Draft ${EXPECT_DRAFT}`);
  if (drafts.length) console.log(`     Draft среди мигрированных: ${drafts.map((d) => d.name).join(", ")}`);

  // Третья категория — отдельная видимость, вердикт не меняет (форма @DO 645ac92d)
  console.log(`ВНЕ identity-map: ${outsideMap.length}`);
  for (const d of outsideMap) console.log(`  • ${String(d.name).slice(0, 40)} ${d.status} v${d.version} ep=${d.endpoints}`);
  console.log(`СВОДКА: Published=${published} Draft=${drafts.length} | всего документов в command-apis=${total}`);

  const ok = published >= EXPECT_PUBLISHED && drafts.length <= EXPECT_DRAFT;
  console.log(ok ? "command-matrix: ФАКТ СОВПАЛ С ОЖИДАНИЕМ" : "command-matrix: РАСХОЖДЕНИЕ С ОЖИДАНИЕМ (см. таблицу)");
  return ok ? 0 : 1;
}

// Без process.exit: при живом keep-alive сокете он роняет libuv на Windows (0xC0000409) — проверено дважды.
process.exitCode = await main();
