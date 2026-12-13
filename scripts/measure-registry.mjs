// measure-registry — единый формат замера реестров с МЕТКОЙ ВРЕМЕНИ (правило §10: число без ts читается
// как расхождение; «DTF 21 и DTF 33» — состояния разного времени). Печатает JSON: ts, по артефакту —
// rows/total/active/products/fixtures/byProject, с пагинацией и отказом при недоборе (§13).
//
// Выход: 0 = замер снят; 2 = не удалось (не дочитано / HTTP). Используется как второй независимый источник
// к stand-snapshot @DO и матрице @AR.
import fs from "node:fs";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || process.env.BCC_API_KEY || "").trim();
if (!KEY_FILE) { console.error("НЕ ПРОВЕРЕНО: BCC_API_KEY_FILE/BCC_API_KEY не задан — ключ берётся только из окружения"); process.exit(2); }
import { resolveHost, failTarget } from "./lib/target.mjs";
const HOST = (() => { try { return resolveHost("LIVE_HOST"); } catch (e) { failTarget(e); } })();;
const ARTIFACTS = [
  { name: "bcc", path: "bounded-contexts", idKey: "id", nameKeys: ["name"], groupKey: "project" },
  { name: "cmd", path: "command-apis", idKey: "commandApiId", nameKeys: ["contextName"], groupKey: "contextName" },
];

if (!fs.existsSync(KEY_FILE)) { console.error("measure-registry: нет файла ключа"); process.exitCode = 2; }
else {
  const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
  const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY };
  let code = 2;
  try {
    const report = { ts: new Date().toISOString(), host: new URL(HOST).host, artifacts: {} };
    for (const a of ARTIFACTS) {
      const base = `${HOST}/api/v1/${a.path}`;
      const first = await fetch(`${base}?page=1&pageSize=100`, { headers: H });
      if (!first.ok) throw new Error(`${a.name}: HTTP ${first.status}`);
      const head = await first.json();
      const total = Number(head.total ?? 0);
      let items = Array.isArray(head.items) ? head.items : [];
      let page = 1;
      while (items.length < total && page < 50) {
        page += 1;
        const r = await fetch(`${base}?page=${page}&pageSize=100`, { headers: H });
        if (!r.ok) throw new Error(`${a.name}: страница ${page} HTTP ${r.status}`);
        const chunk = (await r.json()).items || [];
        if (!chunk.length) break;
        items = items.concat(chunk);
      }
      if (items.length < total) throw new Error(`${a.name}: не дочитано ${items.length} из ${total}`);

      const active = items.filter((i) => i.status !== "Deprecated");
      // фикстуры ищем по метке данных: в списке sourceFields нет — дочитываем detail ТОЛЬКО для probe-подобных
      let fixtures = 0;
      for (const it of active) {
        const name = String(a.nameKeys.map((k) => it[k]).find(Boolean) ?? "");
        if (!/probe/i.test(name)) continue;
        const id = it[a.idKey];
        const d = await fetch(`${base}/${id}`, { headers: H }).then((r) => r.json()).catch(() => null);
        if (d?.sourceFields?.["probe.reuse"] === true) fixtures += 1;
      }
      const byGroup = {};
      for (const it of items) {
        const g = String(it[a.groupKey] ?? "(null)");
        byGroup[g] = (byGroup[g] || 0) + 1;
      }
      report.artifacts[a.name] = { rows: items.length, total, active: active.length, products: active.length - fixtures, fixtures, byGroup };
    }
    const text = JSON.stringify(report, null, 1);
    // файл пишет САМ скрипт: редирект `>` в PowerShell 5.1 даёт UTF-16/BOM, и JSON перестаёт читаться
    // (поймано на evidence: JSON.parse падал на «Unexpected token»).
    const outFile = process.env.MEASURE_OUT || process.argv[2];
    if (outFile) { fs.writeFileSync(outFile, text + "\n", "utf8"); console.log(`measure-registry: записано ${outFile}`); }
    console.log(text);
    code = 0;
  } catch (e) {
    console.error(`measure-registry: замер не снят — ${e.message}`);
    code = 2;
  }
  process.exitCode = code;
}
