// check-fixture-versions — negative control гейта @MRD в ОДНОЙ команде (для @DO и приёмки).
//
// Почему это доказательство: три фикстуры uri-name-diff сидят на ПОСТОЯННЫХ designId + apiVersion=1.0.0.
// Пока save-only правка съедается noop, версия НЕ растёт (v1) — это живой симптом дефекта, независимый
// от кода и от named-тестов. После выкатки фикса те же строки обязаны дать v2+ при НЕИЗМЕННОМ total
// (пара designId+apiVersion та же → меняется version внутри строки).
//
// Выход: 0 = фикс применился (все три фикстуры v2+); 1 = ещё noop (pre-fix, ожидаемо); 2 = не смог прочитать.
// Печатает: версии трёх фикстур, total строк Command (для сверки «не вырос»).
import fs from "node:fs";
import { createHash } from "node:crypto";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || "C:/Users/About/Documents/DTF/secrets/bcc-preview-apikey.txt").trim();
if (!fs.existsSync(KEY_FILE)) { console.error("fixture-versions: нет файла ключа"); process.exitCode = 2; }
else {
  const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
  const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY };
  const BASE = `${(process.env.LIVE_HOST || "https://xdiary-vps1.taile0b6ee.ts.net").replace(/\/+$/, "")}/api/v1/command-apis`;
  // designId фикстур считаются ТОЙ ЖЕ формулой, что в зонде: sha1(`${TOOL}:${seed}`) → uuid.
  // Хардкод запрещён: разойдётся при смене seed — и прибор начнёт «не находить» собственные фикстуры.
  const TOOL = "check-uri-name-diff";
  const stableDesignId = (seed) => {
    const h = createHash("sha1").update(`${TOOL}:${seed}`).digest("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  const FIXTURES = [
    { label: "uriName", designId: process.env.FIX1 || stableDesignId("uriName") },
    { label: "noEndpointsReason", designId: process.env.FIX2 || stableDesignId("noEndpointsReason") },
    { label: "sourceFields", designId: process.env.FIX3 || stableDesignId("sourceFields") },
  ];

  let code = 2;
  try {
    // total по пагинации (§13): список Command давно больше одной страницы
    const first = await fetch(`${BASE}?page=1&pageSize=100`, { headers: H });
    if (!first.ok) throw new Error(`список — HTTP ${first.status}`);
    const head = await first.json();
    const total = Number(head.total ?? 0);
    let items = Array.isArray(head.items) ? head.items : [];
    let page = 1;
    while (items.length < total && page < 50) {
      page += 1;
      const r = await fetch(`${BASE}?page=${page}&pageSize=100`, { headers: H });
      const chunk = (await r.json()).items || [];
      if (!chunk.length) break;
      items = items.concat(chunk);
    }
    if (items.length < total) throw new Error(`не дочитано ${items.length} из ${total}`);

    const rows = [];
    for (const f of FIXTURES) {
      const byDesign = await (await fetch(`${BASE}/by-design/${encodeURIComponent(f.designId)}`, { headers: H })).json();
      const list = Array.isArray(byDesign) ? byDesign.filter((d) => String(d?.status) !== "Deprecated") : [];
      if (!list.length) { rows.push({ label: f.label, version: null, id: null }); continue; }
      const doc = list.sort((a, b) => Number(b.version ?? 0) - Number(a.version ?? 0))[0];
      rows.push({ label: f.label, version: Number(doc.version), id: String(doc.commandApiId ?? doc.id).slice(0, 8), status: doc.status });
    }

    console.log(`fixture-versions: total строк Command = ${total} (для сверки «не вырос»)`);
    for (const r of rows) console.log(`  ${r.label.padEnd(20)} id=${r.id ?? "—"} v${r.version ?? "—"} ${r.status ?? ""}`);

    const missing = rows.filter((r) => r.version === null);
    const allFixed = rows.every((r) => Number(r.version) >= 2);
    if (missing.length) {
      console.log(`fixture-versions: НЕ НАЙДЕНЫ фикстуры: ${missing.map((m) => m.label).join(", ")} — проверить designId`);
      code = 2;
    } else if (allFixed) {
      console.log("fixture-versions: OK — все фикстуры v2+, значит save-only правка ПОДНИМАЕТ версию (фикс @MRD применён)");
      code = 0;
    } else {
      console.log("fixture-versions: NOOP — фикстуры на v1: save-only правка не поднимает версию (фикс @MRD не применён, ожидаемо до выкатки)");
      code = 1;
    }
  } catch (e) {
    console.error(`fixture-versions: не смог прочитать реестр — ${e.message}`);
    code = 2;
  }
  process.exitCode = code;
}
