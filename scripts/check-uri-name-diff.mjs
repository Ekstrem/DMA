// check-uri-name-diff — живой зонд класса noop-save для полей пробы Command API: uriName, noEndpointsReason,
// sourceFields. Три сценария, каждый — на СТАБИЛЬНОМ designId (reuse, FE-025).
//
// REUSE (карточка FE-025, основание — измерение @AR/@DO): total реестра считает СТРОКИ = пара
// (designId, apiVersion); Revise/Save строк не добавляют, а каждый прогон «со своим random designId»
// добавляет новую строку (97→157 за 40 минут). Поэтому:
//   • designId — детерминированный от имени сценария (sha1 → uuid), один и тот же между прогонами;
//   • apiVersion — фиксированный 1.0.0 (0.0.x снова плодит строки);
//   • проба НЕ уводится в Deprecated: она остаётся объявленной фикстурой с меткой probe.tool + probe.reuse,
//     иначе следующий прогон упрётся в занятую пару (designId, apiVersion).
//
// Семантика прогона: сначала БАЗОВОЕ значение поля (from), проверяем что оно применилось; затем целевое (to).
// На стенде без фикса оба Save — noop, база не применяется → exit 1 с явным «база не применена».
//
// Выход: 0 = оба применения прошли; 1 = noop; 2 = зонд не выполнен.
// Без process.exit после сети (libuv 0xC0000409 на Windows) — код через process.exitCode.
import fs from "node:fs";
import { createHash } from "node:crypto";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || process.env.BCC_API_KEY || "").trim();
if (!KEY_FILE) { console.error("НЕ ПРОВЕРЕНО: BCC_API_KEY_FILE/BCC_API_KEY не задан — ключ берётся только из окружения"); process.exit(2); }
import { resolveHost, failTarget } from "./lib/target.mjs";
const HOST = (() => { try { return resolveHost("LIVE_HOST"); } catch (e) { failTarget(e); } })();;
const BASE = `${HOST}/api/v1/command-apis`;
const H = { Accept: "application/json", "X-Gravitee-Api-Key": fs.existsSync(KEY_FILE) ? fs.readFileSync(KEY_FILE, "utf8").trim() : "", "Content-Type": "application/json" };
const TOOL = "check-uri-name-diff";
const API_VERSION = "1.0.0"; // фиксирован: пара (designId, apiVersion) — единица строки реестра
// SEED-версия фикстур: если пара (designId, apiVersion) занята DEPRECATED-документом, переиспользовать её
// нельзя (сервис отвечает 409 навсегда) — тогда поднимаем seed, создавая новые строки ОДИН раз.
const SEED = process.env.PROBE_SEED || "v2";
const host = (() => { try { return new URL(BASE).host; } catch { return "(?)"; } })();

/** Детерминированный uuid от имени сценария: один и тот же между прогонами (reuse). */
function stableDesignId(seed) {
  const h = createHash("sha1").update(`${TOOL}:${seed}:${SEED}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const MARK = { "probe.tool": TOOL, "probe.reuse": true };

async function json(url, opts) {
  const r = await fetch(url, { headers: H, ...opts });
  const body = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, body };
}

/** Найти активный документ пробы по designId (reuse): без него — Start, с ним — Revise при Published. */
async function ensureDoc(designId, content) {
  const byDesign = await json(`${BASE}/by-design/${encodeURIComponent(designId)}`);
  const list = Array.isArray(byDesign.body) ? byDesign.body : [];
  const active = list.filter((d) => String(d?.status) !== "Deprecated");
  if (active.length === 0) {
    const started = await json(BASE, { method: "POST", body: JSON.stringify({ ...content, designId, apiVersion: API_VERSION }) });
    if (!started.ok && started.status === 409) {
      const reasons = JSON.stringify(started.body?.reasons ?? started.body).slice(0, 200);
      throw new Error(`пара designId+apiVersion занята и переиспользовать её нельзя (вероятно Deprecated-документ): ${reasons}. Нужен новый PROBE_SEED (сейчас "${SEED}")`);
    }
    if (!started.ok) throw new Error(`Start → ${started.status}: ${JSON.stringify(started.body).slice(0, 160)}`);
    const id = started.body.commandApiId ?? started.body.id ?? started.body.aggregateId;
    return { id, version: started.body.version, created: true };
  }
  const doc = active.sort((a, b) => Number(b.version ?? 0) - Number(a.version ?? 0))[0];
  const id = doc.commandApiId ?? doc.id;
  let version = doc.version;
  if (String(doc.status) === "Published") {
    const rev = await json(`${BASE}/${id}/revise`, { method: "POST", body: JSON.stringify({ expectedRevision: Number(doc0?.body?.revision ?? version) }) });
    if (!rev.ok) throw new Error(`Revise → ${rev.status}: ${JSON.stringify(rev.body).slice(0, 160)}`);
    version = rev.body.version ?? version;
  }
  return { id, version, created: false };
}

/** Один сценарий: база from → цель to, с проверкой обоих применений. */
async function scenario(label, field, from, to, extra = {}, expectation = "canonical") { // ADR-005 §3: sourceFields — аннотация; uriName/noEndpointsReason — канон
  const designId = stableDesignId(label);
  const content = { contextName: "probe: uriName diff", apiVersion: API_VERSION, endpoints: [], busEvents: [], requestDtos: [], responseDto: { aggregateId: "Guid", version: "long", result: "Success", reasons: "string[]", isSuccess: true }, sourceFields: { ...MARK }, ...extra };
  const { id, version, created } = await ensureDoc(designId, content);
  const mvOf = (d) =>
    d?.modelEdition !== undefined ? { v: String(d.modelEdition), field: "modelEdition" }
      : d?.modelVersion !== undefined ? { v: String(d.modelVersion), field: "modelVersion (промежуточное имя)" }
        : d?.version !== undefined ? { v: String(d.version), field: "version (legacy)" } : { v: "?", field: "нет" };
  const conc = (d) => ({ expectedRevision: Number(d?.revision) });
  // БАЗА сравнения — readback ДО правки: modelEdition и revision. После ADR-005 поля `version` в DTO нет,
  // поэтому прежнее сравнение «с version» давало ложное «неизменна: false» даже без нарушения.
  const doc0 = await json(`${BASE}/${id}`);
  const mv0 = mvOf(doc0.body).v;
  const rev0 = doc0.body?.revision ?? null; // легаси: поля нет — тогда «не наблюдаем»
  const withMark = (v) => (field === "sourceFields" ? { ...(v ?? {}), ...MARK } : { ...MARK });
  const same = (got, want) => (typeof want === "string" ? got === want : Boolean(got) && Object.entries(want).every(([k, v]) => JSON.stringify(got?.[k] ?? null) === JSON.stringify(v)));

  // 1) база: применение from. Без неё сравнение «стало to» бессмысленно (могло остаться с прошлого прогона)
  const s1 = await json(`${BASE}/${id}/draft`, { method: "POST", body: JSON.stringify({ ...content, ...conc(doc0.body), [field]: from, sourceFields: withMark(from) }) });
  if (!s1.ok) throw new Error(`${label}: Save(база) → ${s1.status}: ${JSON.stringify(s1.body).slice(0, 160)}`);
  const g1 = await json(`${BASE}/${id}`);
  const baselineOk = same(g1.body?.[field], from);

  // 2) цель: применение to
  const s2 = await json(`${BASE}/${id}/draft`, { method: "POST", body: JSON.stringify({ ...content, ...conc(g1.body), [field]: to, sourceFields: withMark(to) }) });
  const g2 = await json(`${BASE}/${id}`);
  const applied = same(g2.body?.[field], to);
  const mvAfter = mvOf(g2.body);
  // ADR-005: аннотации не меняют ни modelEdition, ни revision
  const versionStable = mvAfter.v === mv0;
  const revStable = g2.body?.revision === undefined || g2.body?.revision === null ? null : String(g2.body.revision) === String(rev0);
  const revNote = revStable === null ? "revision: НЕ НАБЛЮДАЕМ" : `revision неизменен: ${revStable}`;
  console.log(`uri-name-diff: [${label}] ${created ? "создан" : "переиспользован"} id=${String(id).slice(0, 8)} | база ${baselineOk ? "применена" : "НЕ применена"} | цель ${applied ? "применена" : "NOOP"} | modelEdition ${mv0} → ${mvAfter.v} (неизменна: ${versionStable}; поле: ${mvAfter.field}) | ${revNote}`);
  return { label, applied, baselineOk, versionStable, revStable, expectation };
}

async function main() {
  if (!H["X-Gravitee-Api-Key"]) { console.error("uri-name-diff: нет файла ключа — зонд невозможен"); return 2; }
  console.log(`uri-name-diff: стенд = ${host} | reuse designId + apiVersion=${API_VERSION}`);

  if (process.argv.includes("--sweep")) {
    // уборка ОСИРОТЕВШИХ проб (старые random-designId экземпляры); reuse-фикстуры не трогаем
    const r = await json(`${BASE}?page=1&pageSize=100`);
    const items = Array.isArray(r.body.items) ? r.body.items : [];
    let removed = 0;
    for (const it of items.filter((i) => i.status !== "Deprecated")) {
      const d = await json(`${BASE}/${it.commandApiId ?? it.id}`);
      const sf = d.body?.sourceFields ?? {};
      if (String(sf["probe.tool"] ?? "") !== TOOL || sf["probe.reuse"] === true) continue;
      const res = await json(`${BASE}/${it.commandApiId ?? it.id}/deprecate`, { method: "POST", body: JSON.stringify({ reason: `orphan probe of ${TOOL}, swept`, expectedRevision: Number(d.body.revision ?? d.body.version) }) });
      console.log(`uri-name-diff: sweep ${String(it.commandApiId ?? it.id).slice(0, 8)} deprecate ${res.status}`);
      if (res.ok) removed += 1;
    }
    console.log(`uri-name-diff: sweep — осиротевших убрано ${removed}`);
    return 0;
  }

  try {
    const results = [];
    results.push(await scenario("uriName", "uriName", "probe-uri", "probe-uri-v2"));
    results.push(await scenario("noEndpointsReason", "noEndpointsReason", "probe: reason one", "probe: reason two", { endpoints: [] }));
    results.push(await scenario("sourceFields", "sourceFields", { probe: "one" }, { probe: "two" }, {}, "annotation"));
    const ok = results.every((x) => x.applied);
    const baselineBroken = results.some((x) => !x.baselineOk);
    // ADR-005 §3: АННОТАЦИЯ (sourceFields) не меняет ни modelEdition, ни revision; КАНОН (uriName,
    // noEndpointsReason, endpoints) обязан их поднять (MINOR + revision). Раньше зонд требовал неизменности
    // от всех трёх полей — это был неверный критерий, и он «нашёл дефект» там, где семантика верна.
    const annotation = results.filter((x) => x.expectation === "annotation");
    const canonical = results.filter((x) => x.expectation === "canonical");
    const annotationBroken = annotation.filter((x) => x.applied && (x.versionStable === false || x.revStable === false));
    const canonicalStuck = canonical.filter((x) => x.applied && x.versionStable === true && x.revStable === true);
    if (annotationBroken.length) {
      console.log(`uri-name-diff: НАРУШЕНИЕ — аннотация подняла оси: ${annotationBroken.map((b) => b.label).join(", ")} (ADR-005 §3: sourceFields меняет только sourceFieldsHash)`);
      return 1;
    }
    if (canonicalStuck.length) {
      console.log(`uri-name-diff: НАРУШЕНИЕ — каноническая правка НЕ подняла оси: ${canonicalStuck.map((b) => b.label).join(", ")} (ADR-005 §3: канон — MINOR + revision)`);
      return 1;
    }
    if (ok) { console.log("uri-name-diff: OK — аннотация (sourceFields) оси не меняет, канон (uriName/noEndpointsReason) их поднимает — как требует ADR-005 §3"); return 0; }
    console.log(baselineBroken
      ? `uri-name-diff: NOOP — базовое значение не применилось (${results.filter((x) => !x.baselineOk).map((x) => x.label).join(", ")}); это noop-save до фикса @MRD`
      : `uri-name-diff: NOOP — потеряны поля: ${results.filter((x) => !x.applied).map((x) => x.label).join(", ")}`);
    return 1;
  } catch (e) {
    console.error(`uri-name-diff: ЗОНД НЕ ВЫПОЛНЕН — ${e.message}`);
    return 2;
  }
}

process.exitCode = await main();