// check-uri-name-diff — живой зонд класса noop-save для ПОЛЕЙ ПРОБЫ Command API:
// меняет ТОЛЬКО uriName (и только noEndpointsReason) при неизменном canonical и проверяет, применилось ли.
//
// Зачем: @AR dba102c3 нашёл в ee13e55, что validation.rs::draft_matches_document строит probe из document
// с полями draft, но НЕ копирует draft.uri_name и draft.no_endpoints_reason → save, меняющий только их,
// даёт тот же editable_hash → is_noop_save=true → молча теряется. Это тот же класс, что п.(в) sourceFields
// в BCC, но мой check:source-fields-diff его НЕ покрывает (проверяет только source_fields) — честная граница.
//
// Метод: GET живого Published Command-документа как канонический шаблон контента → Start на СВОЁМ uuid4
// designId с uriName="probe-uri" → Save с uriName="probe-uri-v2" и ТЕМ ЖЕ контентом → GET.
// Выход: 0 = правка применяется (uriName изменился); 1 = noop (правка молча потеряна); 2 = зонд не выполнен.
// Cleanup в finally: проба переводится в Deprecated (DELETE в API нет).
// Ключ/адрес — BCC_API_KEY_FILE / LIVE_HOST. В npm test/CI не включать: нужен ключ и сеть.
import fs from "node:fs";
import { randomUUID } from "node:crypto";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || "C:/Users/About/Documents/DTF/secrets/bcc-preview-apikey.txt").trim();
if (!fs.existsSync(KEY_FILE)) {
  console.error("uri-name-diff: нет файла ключа — зонд невозможен");
  process.exit(2);
}
const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
const HOST = (process.env.LIVE_HOST || "https://xdiary-vps1.taile0b6ee.ts.net").replace(/\/+$/, "");
const BASE = `${HOST}/api/v1/command-apis`;
const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY, "Content-Type": "application/json" };
const URL0 = (() => { try { return new URL(BASE).host; } catch { return "(некорректный адрес)"; } })();
console.log(`uri-name-diff: стенд = ${URL0}`);

let id = null;
let exitCode = 2;
try {
  // 1) канонический шаблон из живого Published-документа (гарантирует прохождение валидации Start)
  const list = await (await fetch(`${BASE}?page=1&pageSize=100`, { headers: H })).json();
  const sample = (list.items || []).find((i) => i.status === "Published");
  if (!sample) throw new Error("нет Published Command-документа — шаблон взять неоткуда");
  const src = await (await fetch(`${BASE}/${sample.commandApiId}`, { headers: H })).json();
  const content = {
    contextName: src.contextName,
    apiVersion: src.apiVersion,
    endpoints: src.endpoints ?? [],
    busEvents: src.busEvents ?? [],
    requestDtos: src.requestDtos ?? [],
    responseDto: src.responseDto,
  };
  if (!content.responseDto) throw new Error("у шаблона нет responseDto — Start не пройдёт");

  // 2) Start на своём designId с uriName
  const s = await fetch(BASE, { method: "POST", headers: H, body: JSON.stringify({ ...content, designId: randomUUID(), uriName: "probe-uri" }) });
  const sj = await s.json().catch(() => ({}));
  if (!s.ok) throw new Error(`Start → ${s.status}: ${JSON.stringify(sj).slice(0, 200)}`);
  id = sj.commandApiId ?? sj.id ?? sj.aggregateId;
  if (!id) throw new Error("Start OK, но id не найден; ключи: " + Object.keys(sj).join(","));
  const v0 = sj.version;
  console.log(`uri-name-diff: Start ${s.status} v${v0} id=${String(id).slice(0, 8)} uriName="probe-uri"`);

  // 3) Save, меняющий ТОЛЬКО uriName (canonical тот же)
  const r = await fetch(`${BASE}/${id}/draft`, { method: "POST", headers: H, body: JSON.stringify({ ...content, expectedVersion: v0, uriName: "probe-uri-v2" }) });
  const rj = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Save → ${r.status}: ${JSON.stringify(rj).slice(0, 200)}`);
  const g = await (await fetch(`${BASE}/${id}`, { headers: H })).json();
  const got = g?.uriName;
  const applied = got === "probe-uri-v2";
  console.log(`uri-name-diff: Save ${r.status} v${rj.version ?? "?"} (было v${v0}) | GET uriName=${JSON.stringify(got)} | ожидалось "probe-uri-v2"`);
  exitCode = applied ? 0 : 1;
  console.log(applied
    ? "uri-name-diff: OK — правка uriName применяется (фикс probe на стенде есть)"
    : "uri-name-diff: NOOP — правка uriName молча потеряна (@AR dba102c3 подтверждён на стенде)");
} catch (e) {
  console.error(`uri-name-diff: ЗОНД НЕ ВЫПОЛНЕН — ${e.message}`);
  exitCode = 2;
} finally {
  if (id) {
    try {
      const d = await (await fetch(`${BASE}/${id}`, { headers: H })).json();
      const res = await fetch(`${BASE}/${id}/deprecate`, { method: "POST", headers: H, body: JSON.stringify({ reason: "uriName noop probe, self-cleanup", expectedVersion: d?.version }) });
      console.log(`uri-name-diff: cleanup deprecate ${res.status}${res.ok ? "" : ` — ПРОБА ОСТАЛАСЬ, id=${id}`}`);
    } catch (e) {
      console.error(`uri-name-diff: cleanup НЕ ВЫПОЛНЕН — проба осталась, id=${id} (${e.message})`);
    }
  }
}
process.exitCode = exitCode;
