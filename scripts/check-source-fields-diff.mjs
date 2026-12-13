// check-source-fields-diff — живой зонд п.(в) шестого SHA на СТАБИЛЬНОМ designId (reuse, FE-025).
//
// Что проверяет: применяет ли SaveDraft diff sourceFields при неизменном canonical. Метод: база project=Chat
// → цель project=DTF (canonical тот же) → GET. На стенде без фикса Save — noop, база не применяется → exit 1.
//
// REUSE (FE-025): total реестра = СТРОКИ = пара (designId, apiVersion); каждый прогон «со своим random
// designId» добавлял строку. Теперь designId детерминирован от имени инструмента, проба НЕ уводится
// в Deprecated (объявленная фикстура с меткой probe.tool + probe.reuse) — иначе следующая пара (designId,
// apiVersion) была бы занята. Проба видна аудиту по метке и не входит в identity-map.
//
// Выход: 0 = правка применяется; 1 = noop; 2 = зонд не выполнен. Без process.exit после сети (libuv на Windows).
import fs from "node:fs";
import { createHash } from "node:crypto";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || process.env.BCC_API_KEY || "").trim();
if (!KEY_FILE) { console.error("НЕ ПРОВЕРЕНО: BCC_API_KEY_FILE/BCC_API_KEY не задан — ключ берётся только из окружения"); process.exit(2); }
import { resolveBase, failTarget } from "./lib/target.mjs";
const BASE = (() => { try { return resolveBase("BCC_BASE_URL"); } catch (e) { failTarget(e); } })();;
const HOST = (() => { try { return new URL(BASE).host; } catch { return "(некорректный адрес)"; } })();
const H = { Accept: "application/json", "X-Gravitee-Api-Key": fs.existsSync(KEY_FILE) ? fs.readFileSync(KEY_FILE, "utf8").trim() : "", "Content-Type": "application/json" };
const TOOL = "check-source-fields-diff";
const API_VERSION = "1.0.0";
const MARK = { "probe.tool": TOOL, "probe.reuse": true };
const DESIGN_ID = (() => {
  const h = createHash("sha1").update(TOOL).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
})();
const body = {
  name: "probe: sourceFields diff",
  purpose: "probe: SaveDraft diff sourceFields (reuse fixture)",
  classification: "Core",
  role: "Execution",
  inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [],
};
console.log(`source-fields-diff: стенд = ${HOST} | reuse designId=${DESIGN_ID.slice(0, 8)}…`);

async function json(url, opts) {
  const r = await fetch(url, { headers: H, ...opts });
  return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
}

/** Наш документ по стабильному designId: список фильтруем designId (BCC), затем detail по id. */
async function findDoc() {
  const r = await json(`${BASE}?designId=${encodeURIComponent(DESIGN_ID)}&page=1&pageSize=50`);
  const items = Array.isArray(r.body.items) ? r.body.items : [];
  const mine = items.filter((i) => String(i.designId) === DESIGN_ID && String(i.status) !== "Deprecated");
  if (!mine.length) return null;
  const doc = mine.sort((a, b) => Number(b.version ?? 0) - Number(a.version ?? 0))[0];
  const d = await json(`${BASE}/${doc.id}`);
  return d.body?.id ? d.body : doc;
}

async function main() {
  if (!H["X-Gravitee-Api-Key"]) { console.error("source-fields-diff: нет файла ключа — проверка невозможна"); return 2; }
  try {
    let doc = await findDoc();
    let id;
    let version;
    if (doc) {
      id = doc.id;
      version = doc.version;
      if (String(doc.status) === "Published") {
        // ADR-005 (@AR 91e822b0): на записи только expectedRevision, alias expectedVersion не возвращаем
        const rev = await json(`${BASE}/${id}/revise`, { method: "POST", body: JSON.stringify({ expectedRevision: Number(doc.revision ?? doc.version) }) });
        if (!rev.ok) throw new Error(`Revise → ${rev.status}`);
        version = rev.body.version ?? version;
      }
      console.log(`source-fields-diff: reuse существующего id=${String(id).slice(0, 8)} v${version} (${doc.status})`);
    } else {
      const started = await json(BASE, { method: "POST", body: JSON.stringify({ ...body, designId: DESIGN_ID, sourceFields: { project: "Chat", ...MARK } }) });
      if (!started.ok) throw new Error(`Start → ${started.status} — зонд не выполнен`);
      const key = ["id", "canvasId", "aggregateId", "boundedContextId"].find((k) => typeof started.body[k] === "string");
      if (!key) throw new Error("Start OK, но id не найден; ключи: " + Object.keys(started.body).join(","));
      id = started.body[key];
      version = started.body.version;
      console.log(`source-fields-diff: создан id=${String(id).slice(0, 8)} v${version}`);
    }

    // КРИТЕРИЙ ADR-005 (канон 2026-12-13): правка ТОЛЬКО аннотации → аннотация применяется (readback),
    // version НЕ меняется (у документа это MAJOR.MINOR), revision НЕ меняется (revision — ось сохранений
    // КАНОНА), total реестра НЕ растёт. «v2+» окончательно отменён: версия больше не доказательство.
    // ВЕРСИЯ ДОКУМЕНТА = modelVersion (MAJOR.MINOR). EDM-агрегат имеет свой Version (timestamp) — это ДРУГАЯ
    // сущность, её в документах не читаем. Пока рантайм отдаёт legacy `version`, берём его с явной пометкой.
    const mvOf = (d) =>
      d?.modelEdition !== undefined && d?.modelEdition !== null ? { v: String(d.modelEdition), field: "modelEdition" }
        : d?.modelVersion !== undefined && d?.modelVersion !== null ? { v: String(d.modelVersion), field: "modelVersion (промежуточное имя)" }
          : d?.version !== undefined && d?.version !== null ? { v: String(d.version), field: "version (legacy)" }
            : { v: "?", field: "нет" };
    const normVersion = (v) => (v === undefined || v === null ? "?" : String(v));
    const revOf = (d) => (d?.revision !== undefined && d?.revision !== null ? Number(d.revision) : null); // легаси: поля нет
    // ADR-005 (@AR 91e822b0): на записи ось одна — expectedRevision. Alias expectedVersion НЕ возвращаем;
    // легаси-маппинг допускается только на ЧТЕНИИ (v7 → modelEdition 1.6 / revision 7).
    const conc = (d) => ({ expectedRevision: revOf(d) });
    const totalRows = async () => {
      const f = await json(`${BASE}?page=1&pageSize=100`);
      const total = Number(f.body.total ?? 0);
      let items = Array.isArray(f.body.items) ? f.body.items : [];
      let page = 1;
      while (items.length < total && page < 50) {
        page += 1;
        const r = await json(`${BASE}?page=${page}&pageSize=100`);
        const chunk = r.body.items || [];
        if (!chunk.length) break;
        items = items.concat(chunk);
      }
      return items.length; // считаем ФАКТИЧЕСКИ прочитанное, а не заявленное total (§13)
    };
    const before = await json(`${BASE}/${id}`);
    const mvB = mvOf(before.body);
    const vBefore = normVersion(mvB.v);
    const revBefore = revOf(before.body);
    const sfHashOf = (d) => (typeof d?.sourceFieldsHash === "string" && d.sourceFieldsHash ? d.sourceFieldsHash : null);
    const hashBefore = sfHashOf(before.body);
    const rowsBefore = await totalRows();

    // 1) база: project=Chat (без неё сравнение цели бессмысленно — могло остаться с прошлого прогона)
    const s1 = await json(`${BASE}/${id}/draft`, { method: "POST", body: JSON.stringify({ ...body, sourceFields: { project: "Chat", ...MARK }, ...conc(before.body) }) });
    if (!s1.ok) throw new Error(`Save(база) → ${s1.status}: ${JSON.stringify(s1.body).slice(0, 140)}`);
    const g1 = await json(`${BASE}/${id}`);
    const baselineOk = g1.body?.sourceFields?.project === "Chat";
    const hashAfterBaseline = sfHashOf(g1.body); // хеш состояния после базы: с ним и сравниваем цель


    // 2) цель: project=DTF, канон НЕ меняем
    const s2 = await json(`${BASE}/${id}/draft`, { method: "POST", body: JSON.stringify({ ...body, sourceFields: { project: "DTF", ...MARK }, ...conc(g1.body) }) });
    const g2 = await json(`${BASE}/${id}`);
    const applied = g2.body?.sourceFields?.project === "DTF";
    const mvA = mvOf(g2.body);
    const vAfter = normVersion(mvA.v);
    const revAfter = revOf(g2.body);
    const hashAfter = sfHashOf(g2.body);
    // НЕГАТИВНЫЙ СЛУЧАЙ (ADR-005 §4): повторное сохранение ТЕХ ЖЕ аннотаций не должно менять sourceFieldsHash.
    const s3 = await json(`${BASE}/${id}/draft`, { method: "POST", body: JSON.stringify({ ...body, sourceFields: { project: "DTF", ...MARK }, ...conc(g2.body) }) });
    const g3 = await json(`${BASE}/${id}`);
    const hashAfterRepeat = sfHashOf(g3.body);
    const rowsAfter = await totalRows();

    const versionSame = vAfter === vBefore;
    const revisionSame = revBefore === null || revAfter === null ? null : revAfter === revBefore; // null = поля ещё нет в DTO
    const totalSame = rowsAfter === rowsBefore;
    // ось аннотаций: хеш ОБЯЗАН измениться от правки и НЕ измениться от повторного сохранения; пока поля нет — «не наблюдаем»
    // сравниваем ЦЕЛЬ с БАЗОЙ, а не с состоянием «до прогона»: за цикл Chat→DTF значение может вернуться к исходному,
    // и тогда «до/после» ложнопоказывает «хеш не изменился» (поймано на 2-м круге proof).
    const hashChanged = hashAfterBaseline === null || hashAfter === null ? null : hashAfter !== hashAfterBaseline;
    const hashNoOpOnRepeat = hashAfter === null || hashAfterRepeat === null ? null : hashAfterRepeat === hashAfter;
    const revisionNote = revisionSame === null ? "revision: НЕ НАБЛЮДАЕМ (поля нет в DTO)" : `revision ${revBefore} → ${revAfter} (неизменен: ${revisionSame})`;
    const hashNote = hashChanged === null
      ? "sourceFieldsHash: НЕ НАБЛЮДАЕМ (поля нет в DTO)"
      : `sourceFieldsHash изменился: ${hashChanged} | повтор не меняет: ${hashNoOpOnRepeat}`;
    console.log(`source-fields-diff: база ${baselineOk ? "применена" : "НЕ применена"} | цель ${applied ? "применена" : "NOOP"} | project=${JSON.stringify(g2.body?.sourceFields?.project)} | modelEdition ${vBefore} → ${vAfter} (неизменна: ${versionSame}; поле: ${mvA.field}) | ${revisionNote} | ${hashNote} | total ${rowsBefore} → ${rowsAfter} (не вырос: ${totalSame})`);

    const hashOk = hashChanged !== false && hashNoOpOnRepeat !== false; // «не наблюдаем» не считается провалом, но печатается
    if (applied && versionSame && revisionSame !== false && totalSame && hashOk) {
      console.log(hashChanged === null
        ? "source-fields-diff: OK — аннотация применена при НЕИЗМЕННЫХ version и revision, total не вырос (ось sourceFieldsHash ещё не в DTO — НЕ НАБЛЮДАЕМ)"
        : "source-fields-diff: OK — аннотация применена при НЕИЗМЕННЫХ version и revision, sourceFieldsHash изменился (повтор его не меняет), total не вырос (ADR-005)");
      return 0;
    }
    if (applied && hashChanged === false) return console.log("source-fields-diff: НАРУШЕНИЕ — аннотация применена, но sourceFieldsHash НЕ изменился (ADM-005: ось аннотаций — хеш)"), 1;
    if (applied && hashNoOpOnRepeat === false) return console.log("source-fields-diff: НАРУШЕНИЕ — повторное сохранение тех же аннотаций изменило sourceFieldsHash (ADR-005 §4: no-op не должен менять ось)"), 1;
    if (applied && !versionSame) return console.log(`source-fields-diff: НАРУШЕНИЕ — аннотация применена, но version изменилась ${vBefore} → ${vAfter} (ADR-005: аннотации версию не меняют)`), 1;
    if (applied && revisionSame === false) return console.log(`source-fields-diff: НАРУШЕНИЕ — аннотация применена, но revision изменился ${revBefore} → ${revAfter} (ADR-005: revision — ось канона)`), 1;
    if (applied && !totalSame) return console.log(`source-fields-diff: НАРУШЕНИЕ — total вырос ${rowsBefore} → ${rowsAfter}`), 1;
    console.log(baselineOk
      ? "source-fields-diff: NOOP — цель не применилась (правка молча потеряна)"
      : "source-fields-diff: NOOP — не применилась даже БАЗА (правка sourceFields съедается)");
    return 1;
  } catch (e) {
    console.error(`source-fields-diff: ЗОНД НЕ ВЫПОЛНЕН — ${e.message}`);
    return 2;
  }
}

process.exitCode = await main();
