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

const KEY_FILE = (process.env.BCC_API_KEY_FILE || process.env.BCC_API_KEY || "").trim();
if (!KEY_FILE) { console.error("НЕ ПРОВЕРЕНО: BCC_API_KEY_FILE/BCC_API_KEY не задан — ключ берётся только из окружения"); process.exit(2); }
if (!fs.existsSync(KEY_FILE)) { console.error("fixture-versions: нет файла ключа"); process.exitCode = 2; }
else {
  const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
  const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY };
  const BASE = `${(() => { const h = (process.env.LIVE_HOST || ""); if (!h) { console.error("НЕ ПРОВЕРЕНО: LIVE_HOST не задан — прод не дефолт"); process.exit(2); } return h.replace(/\/+$/, ""); })()}/api/v1/command-apis`;
  // designId фикстур считаются ТОЙ ЖЕ формулой, что в зонде: sha1(`${TOOL}:${seed}`) → uuid.
  // Хардкод запрещён: разойдётся при смене seed — и прибор начнёт «не находить» собственные фикстуры.
  const TOOL = "check-uri-name-diff";
  const stableDesignId = (seed) => {
    // seed-версия ДОЛЖНА совпадать с зондом: иначе прибор ищет старые (Deprecated) пары
    const SEED = process.env.PROBE_SEED || "v2";
    const h = createHash("sha1").update(`${TOOL}:${seed}:${SEED}`).digest("hex");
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

    // КРИТЕРИЙ ADR-005 (канон 2026-12-13): аннотации НЕ меняют version (у документа MAJOR.MINOR) и НЕ меняют
    // revision (ось сохранений канона). Поэтому «v2+» отменён окончательно: успех = поле ПРИМЕНИЛОСЬ (readback),
    // version/revision те же, total не вырос. Отсутствие полей revision/sourceFieldsHash в DTO печатаем честно.
    const rows = [];
    for (const f of FIXTURES) {
      const byDesign = await (await fetch(`${BASE}/by-design/${encodeURIComponent(f.designId)}`, { headers: H })).json();
      const list = Array.isArray(byDesign) ? byDesign.filter((d) => String(d?.status) !== "Deprecated") : [];
      if (!list.length) { rows.push({ label: f.label, version: null, id: null }); continue; }
      const head = list.sort((a, b) => Number(String(b.version).split(".")[0] ?? 0) - Number(String(a.version).split(".")[0] ?? 0))[0];
      const id = head.commandApiId ?? head.id;
      const d = await (await fetch(`${BASE}/${id}`, { headers: H })).json();
      // применённость читаем по тому же полю, что и зонд: uriName / noEndpointsReason / sourceFields.project
      // contentHash у Command живёт в publication (проверено фактом: top-level его нет); у BCC поля нет вовсе
      const contentHash = d?.contentHash ?? d?.publication?.contentHash ?? null;
      const sfHash = d?.sourceFieldsHash ?? null;
      // поле, которое реально пишет зонд: для sourceFields-сценария это sourceFields.probe (не project)
      const appliedValue = f.label === "sourceFields" ? (d?.sourceFields?.probe ?? null) : (d?.[f.label] ?? null);
      rows.push({
        label: f.label,
        id: String(id).slice(0, 8),
        version: d?.modelEdition ?? d?.modelVersion ?? d?.version ?? null, // документная ось; ниже — фолбэки на промежуточное и legacy имя
        versionField: d?.modelEdition !== undefined ? "modelEdition" : d?.modelVersion !== undefined ? "modelVersion (промежуточное имя)" : "version (legacy)",
        revision: d?.revision ?? null, // может отсутствовать в DTO — это фиксируем, а не выдумываем
        applied: appliedValue !== null && String(appliedValue).trim() !== "",
        contentHash,
        sfHash,
        value: appliedValue,
        status: d?.status,
      });
    }

    console.log(`fixture-versions: total строк Command = ${total} (для сверки «не вырос»)`);
    for (const r of rows) {
      const rev = r.revision === null || r.revision === undefined ? "revision: НЕ НАБЛЮДАЕМ" : `revision=${r.revision}`;
      const ch = r.contentHash ? `contentHash=${String(r.contentHash).slice(0, 10)}…` : "contentHash: НЕ НАБЛЮДАЕМ";
      const sfh = r.sfHash ? `sourceFieldsHash=${String(r.sfHash).slice(0, 10)}…` : "sourceFieldsHash: НЕ НАБЛЮДАЕМ";
      console.log(`  ${r.label.padEnd(20)} id=${r.id ?? "—"} modelEdition=${r.version ?? "—"} [${r.versionField ?? "нет"}] ${rev} | ${ch} | ${sfh} | поле применено: ${r.applied} (${JSON.stringify(r.value)})`);
    }

    const missing = rows.filter((r) => r.version === null);
    const appliedCount = rows.filter((r) => r.applied).length;
    if (missing.length) {
      console.log(`fixture-versions: НЕ НАЙДЕНЫ фикстуры: ${missing.map((m) => m.label).join(", ")} — проверить designId`);
      code = 2;
    } else if (appliedCount === rows.length) {
      // ВАЖНО: прибор read-only — он доказывает ПРИМЕНЕНИЕ полей, но НЕ неизменность осей между прогонами
      // (для этого нужна пара состояний; это делает пишущий зонд check-uri-name-diff).
      console.log("fixture-versions: OK — поля аннотаций применены; неизменность modelEdition/revision между прогонами проверяет пишущий зонд (этот прибор read-only)");
      code = 0;
    } else {
      console.log(`fixture-versions: ДЕФЕКТ — поля применены у ${appliedCount} из ${rows.length}: правка аннотации не доезжает (version при этом не менялась, поэтому «v2+» как признак отменён)`);
      code = 1;
    }
  } catch (e) {
    console.error(`fixture-versions: не смог прочитать реестр — ${e.message}`);
    code = 2;
  }
  process.exitCode = code;
}
