// check-source-fields-diff — живой зонд п.(в) шестого SHA: применяет ли SaveDraft diff sourceFields
// при НЕИЗМЕННЁМ canonical (noop-save, @AR f968b48b). Решает, нужен ли гейт bcSaveBlockers (FE-021).
//
// Метод: Start на СВОЁМ uuid4 designId с sourceFields.project=Chat → Save ТОЛЬКО project=DTF (canonical тот же)
// → GET. Применён = project стал DTF.
// Выход: 0 = правка применяется (п.в на стенде; NOOP_SAVE_FIXED можно перевести в true ЖИВЫМ фактом);
//        1 = молча не применена (noop) — гейт остаётся; 2 = зонд не смог выполниться (не проверено).
// Ключ — только из файла (BCC_API_KEY_FILE), в вывод не попадает. Адрес — BCC_BASE_URL.
// В npm test/CI НЕ включать: нужны ключ и сеть.
//
// CLEANUP — В finally, на ЛЮБОМ пути выхода после Start (ошибка парсинга, сети, 5xx). Урок 2026-12-11:
// первый запуск упал на «id не читается из ответа» ДО cleanup и оставил активную Draft в реестре.
// «Самоочищается» верно только если очистка не зависит от успеха остальных шагов.
import fs from "node:fs";
import { randomUUID } from "node:crypto";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || "C:/Users/About/Documents/DTF/secrets/bcc-preview-apikey.txt").trim();
if (!fs.existsSync(KEY_FILE)) {
  console.error("source-fields-diff: нет файла ключа — зонд невозможен");
  process.exit(2);
}
const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
const BASE = (process.env.BCC_BASE_URL || "https://xdiary-vps1.taile0b6ee.ts.net/api/v1/bounded-contexts").trim().replace(/\/+$/, "");
const HOST = (() => { try { return new URL(BASE).host; } catch { return "(некорректный адрес)"; } })();
const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY, "Content-Type": "application/json" };

const base = {
  name: "FE021 noop-probe", purpose: "probe: SaveDraft diff sourceFields", classification: "Core", role: "Execution",
  inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [],
};
// МЕТКА ДАННЫХ (ретро §14a, 2026-12-13): проба опознаётся по probe.tool, а не по имени — имя меняется,
// метка нет. Нужна для --sweep: cleanup в finally НЕ выполняется, если процесс убит извне (например
// `… | Select-Object -First N` останавливает конвейер и убивает дочерний процесс).
const TOOL = "check-source-fields-diff";
const MARK = { "probe.tool": TOOL };
console.log(`source-fields-diff: стенд = ${HOST}`);

if (process.argv.includes("--sweep")) {
  // уборка осиротевших проб ЭТОГО инструмента: активные документы BCC с меткой probe.tool
  let removed = 0;
  let seen = 0;
  try {
    let page = 1;
    let items = [];
    let total = Infinity;
    while (items.length < total && page < 50) {
      const r = await fetch(`${BASE}?page=${page}&pageSize=100`, { headers: H });
      if (!r.ok) throw new Error(`список — HTTP ${r.status}`);
      const j = await r.json();
      total = Number(j.total ?? (j.items || []).length);
      const chunk = j.items || [];
      if (!chunk.length) break;
      items = items.concat(chunk);
      page += 1;
    }
    if (Number.isFinite(total) && items.length < total) throw new Error(`не дочитано ${items.length} из ${total}`);
    for (const it of items.filter((i) => i.status !== "Deprecated")) {
      const d = await (await fetch(`${BASE}/${it.id}`, { headers: H })).json();
      if (String(d?.sourceFields?.["probe.tool"] ?? "") !== TOOL) continue;
      seen += 1;
      const res = await fetch(`${BASE}/${it.id}/deprecate`, { method: "POST", headers: H, body: JSON.stringify({ reason: `orphan probe of ${TOOL}, swept`, expectedVersion: d.version }) });
      console.log(`source-fields-diff: sweep ${String(it.id).slice(0, 8)} (${d.status} v${d.version}) deprecate ${res.status}`);
      if (res.ok) removed += 1;
    }
    console.log(`source-fields-diff: sweep — найдено ${seen}, убрано ${removed}`);
    process.exitCode = 0;
  } catch (e) {
    console.error(`source-fields-diff: sweep не выполнен — ${e.message}`);
    process.exitCode = 2;
  }
} else {

let id = null; // идентификатор пробы — известен сразу после Start
let exitCode = 2;
try {
  const s = await fetch(BASE, { method: "POST", headers: H, body: JSON.stringify({ ...base, designId: randomUUID(), sourceFields: { project: "Chat", ...MARK } }) });
  const sj = await s.json().catch(() => ({}));
  if (!s.ok) throw new Error(`Start → ${s.status} — зонд не выполнен`);
  // ключ идентификатора не угадываем — берём из ответа
  const idKey = ["id", "canvasId", "aggregateId", "boundedContextId"].find((k) => typeof sj[k] === "string" && /^[0-9a-f-]{36}$/i.test(sj[k]));
  if (!idKey) throw new Error("Start OK, но id не найден; ключи: " + Object.keys(sj).join(","));
  id = sj[idKey];
  const v0 = sj.version;

  // canonical НЕ меняем — только sourceFields.project
  const r = await fetch(`${BASE}/${id}/draft`, { method: "POST", headers: H, body: JSON.stringify({ ...base, sourceFields: { project: "DTF", ...MARK }, expectedVersion: v0 }) });
  const rj = await r.json().catch(() => ({}));
  const g = await (await fetch(`${BASE}/${id}`, { headers: H })).json();
  const applied = g?.sourceFields?.project === "DTF";
  console.log(`source-fields-diff: Start ${s.status} v${v0} id=${id.slice(0, 8)} | Save(только project Chat→DTF, canonical неизменен) ${r.status} v${rj.version ?? "?"} | GET project=${JSON.stringify(g?.sourceFields?.project)} v${g?.version}`);
  exitCode = applied ? 0 : 1;
  console.log(applied
    ? "source-fields-diff: OK — правка sourceFields применяется (п.в на стенде; NOOP_SAVE_FIXED → true живым фактом)"
    : "source-fields-diff: NOOP — правка молча не применена; гейт bcSaveBlockers остаётся нужным");
} catch (e) {
  console.error(`source-fields-diff: ЗОНД НЕ ВЫПОЛНЕН — ${e.message}`);
  exitCode = 2;
} finally {
  // cleanup на любом пути, где проба уже создана (DELETE не предусмотрен → Deprecated с причиной)
  if (id) {
    try {
      const d = await (await fetch(`${BASE}/${id}`, { headers: H })).json();
      const res = await fetch(`${BASE}/${id}/deprecate`, { method: "POST", headers: H, body: JSON.stringify({ reason: "FE-021 noop-save probe, self-cleanup", expectedVersion: d?.version }) });
      console.log(`source-fields-diff: cleanup deprecate ${res.status}${res.ok ? "" : ` — ПРОБА ОСТАЛАСЬ на стенде, id=${id}`}`);
    } catch (e) {
      console.error(`source-fields-diff: cleanup НЕ ВЫПОЛНЕН — проба осталась на стенде, id=${id} (${e.message})`);
    }
  }
}
// Выход без обрыва живых сокетов: process.exit() внутри finally с открытым keep-alive соединением
// ронял libuv на Windows (3221226505) вместо честного кода 2. process.exitCode даёт корректный код,
// когда цикл событий опустеет.
process.exitCode = exitCode;
}
