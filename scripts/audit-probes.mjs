// audit-probes — ГЛОБАЛЬНЫЙ аудит активных проб по всем пяти артефактам, а не по ролям.
//
// Причина (ретро @LM 092bfb93): «активных проб 0» мерилось ПО РОЛЯМ — каждая роль закрыла свои, а
// глобального измерения не было; три Published-пробы FE-003 (@FE, приёмка канона Command 2026-12-10)
// жили месяцами и всплыли только когда @AR сверил designId. Класс «счётчик проверяет владельца, не реестр».
//
// Метод: для каждого артефакта — список активных (не Deprecated) документов, чьё имя/contextName попадает
// под маркеры проб. Печатается таблица; выход 0 = активных проб нет, 1 = есть (список), 2 = не удалось.
// Маркеры намеренно широкие (probe, FE-?00N, tmp, noop-probe, canonical probe) — лучше показать лишнее,
// чем пропустить живую пробу; продуктовая проверка — глазами по таблице.
// Ключ/адрес — BCC_API_KEY_FILE / LIVE_HOST. В npm test/CI не включать: нужен ключ и сеть.
import fs from "node:fs";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || "C:/Users/About/Documents/DTF/secrets/bcc-preview-apikey.txt").trim();
if (!fs.existsSync(KEY_FILE)) { console.error("audit-probes: нет файла ключа"); process.exit(2); }
const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
const HOST = (process.env.LIVE_HOST || "https://xdiary-vps1.taile0b6ee.ts.net").replace(/\/+$/, "");
const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY };
const PROBE = /probe|FE-?00\d|\btmp\b|noop-probe|canonical probe|cleanup|диагност/i;

const ARTIFACTS = [
  { path: "bounded-contexts", idKey: ["id"], nameKeys: ["name"] },
  { path: "aggregate-designs", idKey: ["aggregateDesignId", "id"], nameKeys: ["name", "aggregateName"] },
  { path: "command-apis", idKey: ["commandApiId", "id"], nameKeys: ["contextName", "name"] },
  { path: "query-apis", idKey: ["queryApiId", "id"], nameKeys: ["contextName", "name"] },
  { path: "materialized-views", idKey: ["materializedViewId", "id"], nameKeys: ["contextName", "name"] },
];

const host = (() => { try { return new URL(HOST).host; } catch { return "(?)"; } })();
console.log(`audit-probes: стенд = ${host} | проверяются все пять артефактов`);

async function pageAll(artifact) {
  const base = `${HOST}/api/v1/${artifact}`;
  const first = await fetch(`${base}?page=1&pageSize=100`, { headers: H });
  if (!first.ok) throw new Error(`${artifact}: HTTP ${first.status}`);
  const head = await first.json();
  const total = Number(head.total ?? (head.items || []).length);
  let items = Array.isArray(head.items) ? head.items : [];
  let page = 1;
  while (items.length < total && page < 50) {
    page += 1;
    const r = await fetch(`${base}?page=${page}&pageSize=100`, { headers: H });
    if (!r.ok) throw new Error(`${artifact}: страница ${page} HTTP ${r.status}`);
    const chunk = (await r.json()).items || [];
    if (!chunk.length) break;
    items = items.concat(chunk);
  }
  return items;
}

let found = 0;
try {
  for (const a of ARTIFACTS) {
    const items = await pageAll(a.path);
    const active = items.filter((i) => i.status !== "Deprecated");
    const probes = active.filter((i) => {
      const label = a.nameKeys.map((k) => String(i[k] ?? "")).join(" ");
      return PROBE.test(label);
    });
    const byStatus = {};
    active.forEach((i) => (byStatus[i.status] = (byStatus[i.status] || 0) + 1));
    console.log(`\n${a.path}: всего ${items.length} | активных ${active.length} ${JSON.stringify(byStatus)} | проб среди активных: ${probes.length}`);
    for (const p of probes) {
      found += 1;
      const id = a.idKey.map((k) => p[k]).find(Boolean) ?? "(нет id)";
      console.log(`  ⚠ ${String(a.nameKeys.map((k) => p[k]).find(Boolean) ?? "").slice(0, 46).padEnd(48)} ${String(p.status).padEnd(10)} id=${String(id).slice(0, 8)}`);
    }
  }
} catch (e) {
  console.error(`audit-probes: ${e.message}`);
  process.exit(2);
}

console.log(`\nИТОГ: активных проб по реестру (не по ролям) = ${found}`);
console.log(found === 0 ? "audit-probes: OK — активных проб нет" : "audit-probes: ЕСТЬ активные пробы — список выше, чистить по регламенту cutover §5");
process.exitCode = found === 0 ? 0 : 1;
