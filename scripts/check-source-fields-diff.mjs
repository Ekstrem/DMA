// check-source-fields-diff — живой зонд п.(в) шестого SHA: применяет ли SaveDraft diff sourceFields
// при НЕИЗМЕННЁМ canonical (noop-save, @AR f968b48b). Решает, нужен ли гейт bcSaveBlockers (FE-021).
//
// Метод: Start на СВОЁМ uuid4 designId с sourceFields.project=Chat → Save ТОЛЬКО project=DTF (canonical тот же)
// → GET. Применён = project стал DTF. Проба в конце переводится в Deprecated (DELETE в API нет).
// Выход: 0 = правка применяется (п.в на стенде; NOOP_SAVE_FIXED можно перевести в true ЖИВЫМ фактом);
//        1 = молча не применена (noop) — гейт остаётся; 2 = зонд не смог выполниться (не проверено).
// Ключ — только из файла (BCC_API_KEY_FILE), в вывод не попадает. Адрес — BCC_BASE_URL.
// В npm test/CI НЕ включать: нужны ключ и сеть.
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
const designId = randomUUID();
console.log(`source-fields-diff: стенд = ${HOST}`);

const s = await fetch(BASE, { method: "POST", headers: H, body: JSON.stringify({ ...base, designId, sourceFields: { project: "Chat" } }) });
const sj = await s.json().catch(() => ({}));
if (!s.ok) { console.error(`source-fields-diff: Start → ${s.status} — зонд не выполнен`); process.exit(2); }
// ключ идентификатора не угадываем — берём из ответа
const ID_KEYS = ["id", "canvasId", "aggregateId", "boundedContextId"];
const idKey = ID_KEYS.find((k) => typeof sj[k] === "string" && /^[0-9a-f-]{36}$/i.test(sj[k]));
if (!idKey) { console.error("source-fields-diff: Start OK, но id не найден; ключи: " + Object.keys(sj).join(",")); process.exit(2); }
const id = sj[idKey];
const v0 = sj.version;

// canonical НЕ меняем — только sourceFields.project
const r = await fetch(`${BASE}/${id}/draft`, { method: "POST", headers: H, body: JSON.stringify({ ...base, sourceFields: { project: "DTF" }, expectedVersion: v0 }) });
const rj = await r.json().catch(() => ({}));
const g = await (await fetch(`${BASE}/${id}`, { headers: H })).json();
const applied = g?.sourceFields?.project === "DTF";

console.log(`source-fields-diff: Start ${s.status} v${v0} id=${id.slice(0, 8)} | Save(только project Chat→DTF, canonical неизменен) ${r.status} v${rj.version ?? "?"} | GET project=${JSON.stringify(g?.sourceFields?.project)} v${g?.version}`);

// cleanup: перевести пробу в Deprecated (DELETE не предусмотрен)
const d = await fetch(`${BASE}/${id}/deprecate`, { method: "POST", headers: H, body: JSON.stringify({ reason: "FE-021 noop-save probe, self-cleanup", expectedVersion: g?.version ?? v0 }) });
console.log(`source-fields-diff: cleanup deprecate ${d.status}${d.ok ? "" : ` — ПРОБА ОСТАЛАСЬ на стенде, id=${id}`}`);

if (applied) {
  console.log("source-fields-diff: OK — правка sourceFields применяется (п.в на стенде; NOOP_SAVE_FIXED → true живым фактом)");
  process.exit(0);
}
console.log("source-fields-diff: NOOP — правка молча не применена; гейт bcSaveBlockers остаётся нужным");
process.exit(1);
