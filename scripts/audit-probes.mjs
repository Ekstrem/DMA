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

const KEY_FILE = (process.env.BCC_API_KEY_FILE || process.env.BCC_API_KEY || "").trim();
if (!KEY_FILE) { console.error("НЕ ПРОВЕРЕНО: BCC_API_KEY_FILE/BCC_API_KEY не задан — ключ берётся только из окружения"); process.exit(2); }
if (!fs.existsSync(KEY_FILE)) { console.error("audit-probes: нет файла ключа"); process.exit(2); }
const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
import { resolveHost, failTarget } from "./lib/target.mjs";
const HOST = (() => { try { return resolveHost("LIVE_HOST"); } catch (e) { failTarget(e); } })();;
const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY };
const PROBE = /probe|FE-?00\d|\btmp\b|noop-probe|canonical probe|cleanup|диагност/i;

const ARTIFACTS = [
  { path: "bounded-contexts", idKey: ["id"], nameKeys: ["name"], versioned: false },
  { path: "aggregate-designs", idKey: ["aggregateDesignId", "id"], nameKeys: ["name", "aggregateName"], versioned: false },
  { path: "command-apis", idKey: ["commandApiId", "id"], nameKeys: ["contextName", "name"], versioned: true },
  { path: "query-apis", idKey: ["queryApiId", "id"], nameKeys: ["contextName", "name"], versioned: true },
  { path: "materialized-views", idKey: ["materializedViewId", "id"], nameKeys: ["contextName", "name"], versioned: true },
];

// ТРЕТИЙ ПРИЗНАК (@AR b4a25d5c): у продуктовых документов apiVersion = 1.0.0, у синтетических проб — 9.9.x
// или иная. Ловит пробы, которые НЕ отличаются именем (проба, названная как продуктовый контекст).
// Это предупреждение, а не приговор: канон может знать легитимные исключения. --strict превращает
// предупреждение в отказ (exit 1), чтобы «0 проб» нельзя было объявить при синтетических версиях.
const STRICT = process.argv.includes("--strict");
const CANON_VERSION = "1.0.0";
const warnings = [];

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
  // ТРЕТИЙ УРОВЕНЬ ЗАЩИТЫ (@AR 0391318c): список короче total → не дочитали → судить о пробах нельзя.
  // Тот же дефект («первая страница») за сутки поймали у трёх ролей, поэтому отказ, а не тихий ноль.
  const expected = Number(head.total ?? 0);
  if (expected > 0 && items.length < expected) throw new Error(`${artifact}: не дочитано ${items.length} из ${expected}`);
  return items;
}

let found = 0;
let fixtures = 0; // объявленные reuse-фикстуры (FE-025): не нарушения
let unseen = 0; // артефакты, где ни одно поле имени не заполнено — судить о пробах НЕЛЬЗЯ
let fatal = false; // сетевой/страничный отказ: итог не печатаем
const suspects = []; // третий признак (@LM 53c87434): Draft без меток — ПРЕДУПРЕЖДЕНИЕ, не ошибка
try {
  for (const a of ARTIFACTS) {
    const items = await pageAll(a.path);
    const active = items.filter((i) => i.status !== "Deprecated");
    // ЗАЩИТНЫЙ ИНВАРИАНТ (тот же, что рекомендован @DO 2026-12-13): если записи есть, а ни одно
    // ожидаемое поле имени не заполнено — прибор НЕ имеет права печатать «проб 0». Это ровно тот
    // ложный зелёный, который дал global-probe-audit.py до правки: читал name, а у command-apis
    // имя лежит в contextName (name = null у всех) → «0 проб» при 12 реальных.
    if (active.length > 0) {
      const named = active.filter((i) => a.nameKeys.some((k) => String(i[k] ?? "").trim() !== "")).length;
      if (named === 0) {
        unseen += 1;
        console.log(`\n${a.path}: НЕ ВИЖУ ИМЯ — активных ${active.length}, ни одно из полей [${a.nameKeys.join(", ")}] не заполнено. Судить о пробах нельзя.`);
        continue;
      }
    }
    const probes = active.filter((i) => {
      const label = a.nameKeys.map((k) => String(i[k] ?? "")).join(" ");
      return PROBE.test(label);
    });
    // ТРЕТИЙ ПРИЗНАК (@AR b4a25d5c): синтетическая apiVersion у активного документа = проба, даже если
    // имя продуктовое. Проверяем только артефакты, у которых apiVersion есть в DTO.
    if (a.versioned) {
      for (const i of active) {
        const ver = String(i.apiVersion ?? "").trim();
        if (ver && ver !== CANON_VERSION) {
          warnings.push({ artifact: a.path, name: String(a.nameKeys.map((k) => i[k]).find(Boolean) ?? "?"), apiVersion: ver, id: String(a.idKey.map((k) => i[k]).find(Boolean) ?? "?") });
        }
      }
    }
    const byStatus = {};
    active.forEach((i) => (byStatus[i.status] = (byStatus[i.status] || 0) + 1));
    console.log(`\n${a.path}: всего ${items.length} | активных ${active.length} ${JSON.stringify(byStatus)} | проб среди активных: ${probes.length}`);
    // REUSE-ФИКСТУРЫ (FE-025): после перехода приборов на стабильный designId проба живёт ПОСТОЯННО —
    // это объявленная фикстура, а не мусор. Отличаем по метке данных probe.reuse в detail (list её не отдаёт),
    // иначе аудит краснел бы на собственных приборах.
    for (const p of probes) {
      const pid = p[a.idKey[0]] ?? p.id;
      let reuse = false;
      try {
        const d = await fetch(`${HOST}/api/v1/${a.path}/${pid}`, { headers: H }).then((r) => r.json());
        reuse = d?.sourceFields?.["probe.reuse"] === true;
      } catch { /* detail недоступен — считаем нарушением, чтобы не прятать */ }
      if (reuse) {
        fixtures += 1;
        console.log(`  ◆ ${String(a.nameKeys.map((k) => p[k]).find(Boolean) ?? "").slice(0, 46).padEnd(48)} ${String(p.status).padEnd(10)} объявленная фикстура (reuse)`);
        continue;
      }
      found += 1;
      const id = a.idKey.map((k) => p[k]).find(Boolean) ?? "(нет id)";
      console.log(`  ⚠ ${String(a.nameKeys.map((k) => p[k]).find(Boolean) ?? "").slice(0, 46).padEnd(48)} ${String(p.status).padEnd(10)} id=${String(id).slice(0, 8)}`);
    }
    // ТРЕТИЙ ПРИЗНАК как ПРЕДУПРЕЖДЕНИЕ (@LM 53c87434): активный Draft БЕЗ имени-маркера, БЕЗ probe.tool и
    // БЕЗ probe.reuse — «возможно продукт, возможно забытая проба». В ошибку НЕ переводим: продуктовых Draft
    // в реестре много (ADC 14, Query 6…), иначе получили бы «вечный красный», который перестают читать.
    for (const i of active.filter((x) => String(x.status) === "Draft")) {
      const label = a.nameKeys.map((k) => String(i[k] ?? "")).join(" ");
      if (PROBE.test(label)) continue; // уже разобрано выше как проба
      const pid = a.idKey.map((k) => i[k]).find(Boolean);
      try {
        const d = await fetch(`${HOST}/api/v1/${a.path}/${pid}`, { headers: H }).then((r) => r.json());
        const sf = d?.sourceFields ?? {};
        // УТОЧНЕНИЕ ПО ФАКТУ (@DO 551dae56): 51 подозрение — это шум, в котором тонет сигнал. Предупреждаем
        // только о Draft БЕЗ меток и с ПУСТЫМ sourceFields (как у найденной 2ae62bc7); продуктовые Draft
        // с заполненным sourceFields — норма, их не перечисляем.
        const unmarked = sf["probe.tool"] === undefined && sf["probe.reuse"] !== true && Object.keys(sf).length === 0;
        if (unmarked) suspects.push({ artifact: a.path, name: String(a.nameKeys.map((k) => i[k]).find(Boolean) ?? "?"), id: String(pid ?? "?") });
      } catch { /* detail недоступен — не выдумываем подозрение */ }
    }
  }
} catch (e) {
  console.error(`audit-probes: ${e.message}`);
  // БЕЗ process.exit: после сетевых вызовов он роняет libuv на Windows (ассерт UV_HANDLE_CLOSING,
  // код 0xC0000409) — второй такой случай за сутки. Код выставляем, итог не печатаем.
  fatal = true;
  process.exitCode = 2;
}

if (!fatal) {
console.log(`\nИТОГ: активных проб-мусора = ${found} | объявленных reuse-фикстур = ${fixtures} (не нарушения, FE-025)`);
if (warnings.length) {
  console.log(`\nПРЕДУПРЕЖДЕНИЕ (третий признак, @AR b4a25d5c): активных с apiVersion вне ${CANON_VERSION} — ${warnings.length}`);
  for (const w of warnings) console.log(`  ⚠ ${w.artifact}: ${String(w.name).slice(0, 40)} apiVersion=${w.apiVersion} id=${w.id.slice(0, 8)}`);
  console.log(STRICT ? "audit-probes: --strict → предупреждение считается отказом" : "audit-probes: предупреждение (не отказ); для отказа — запустить с --strict");
} else {
  console.log(`ПРЕДУПРЕЖДЕНИЙ нет: активных с apiVersion вне ${CANON_VERSION} — 0`);
}
if (suspects.length) {
  console.log(`\nПРЕДУПРЕЖДЕНИЕ (третий признак @LM 53c87434): активных Draft без меток — ${suspects.length} (возможно продукт, возможно забытая проба)`);
  for (const s of suspects.slice(0, 10)) console.log(`  ? ${s.artifact}: ${String(s.name).slice(0, 40)} id=${s.id.slice(0, 8)}`);
  if (suspects.length > 10) console.log(`  … и ещё ${suspects.length - 10}`);
  console.log("audit-probes: это ПРЕДУПРЕЖДЕНИЕ, не отказ — решает владелец реестра");
}

if (unseen > 0) {
  console.log(`audit-probes: НЕПОЛНЫЙ АУДИТ — по ${unseen} артефакт(ам) нет поля имени; «0 проб» по ним не утверждается`);
  process.exitCode = 2;
} else if (STRICT && warnings.length > 0) {
  process.exitCode = 1;
} else {
  console.log(found === 0 ? "audit-probes: OK — активных проб нет" : "audit-probes: ЕСТЬ активные пробы — список выше, чистить по регламенту cutover §5");
  process.exitCode = found === 0 ? 0 : 1;
}
}
