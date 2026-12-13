// check-canon-parity — parity КАНОНА и КОДА клиента (зона @FE): схемы Loop ↔ то, что клиент реально читает/шлёт.
//
// Зачем: в матрице DoR пункт «parity канона и кода» помечен как «не проверяется». OpenAPI-guard сверяет
// клиент с РАНТАЙМОМ (фикстуры сервисов), а этот прибор — клиент с КАНОНОМ (docs/arch/schemas), поэтому
// расхождение схемы и DTO видно ДО выкатки, а не после.
//
// Проверки:
//  1. В канонических схемах НЕТ корневого поля `version` (наше поле документа — modelEdition; запрещённое имя).
//  2. Оси ADR-005 объявлены: modelEdition, revision, sourceFieldsHash (и apiVersion там, где контракт его имеет).
//  3. Operation-response в схемах Command/Query объявляет modelEdition+revision, а НЕ `version`.
//  4. Код клиента: отправляет `expectedRevision` и НЕ отправляет `expectedVersion`; читает modelEdition/revision;
//     имя `modelVersion` не используется вовсе.
//
// Коды: 0 — parity соблюдён; 1 — расхождение (печатается адресно: файл/путь/поле); 2 — не удалось прочитать.
import fs from "node:fs";
import path from "node:path";

const SCHEMA_DIR = process.env.CANON_SCHEMA_DIR || "C:/Users/About/Documents/DTF/Loop/docs/arch/schemas";
const SRC_DIR = "src/lib";
const ARTIFACTS = ["bounded-context-canvas", "aggregate-design-canvas", "command-api", "query-api", "materialized-views"];
const AXES = ["modelEdition", "revision", "sourceFieldsHash"];

const problems = [];
const notes = [];
const rel = (p) => p.replace(/\\/g, "/").replace("C:/Users/About/Documents/DTF/", "");

function walkProps(node, where, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (node.properties) for (const k of Object.keys(node.properties)) acc.push([k, `${where}.properties`]);
  for (const [k, v] of Object.entries(node)) walkProps(v, `${where}.${k}`, acc);
  return acc;
}

try {
  // ── 1–3: канон
  for (const a of ARTIFACTS) {
    const p = path.join(SCHEMA_DIR, `${a}.schema.json`);
    if (!fs.existsSync(p)) { problems.push(`${a}: схема не найдена (${rel(p)})`); continue; }
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    const rootProps = Object.keys(j.properties ?? {});
    if (rootProps.includes("version")) problems.push(`${a}: корневое поле \`version\` запрещено (наше поле — modelEdition)`);
    for (const axis of AXES) {
      const everywhere = walkProps(j, a).some(([k]) => k === axis);
      if (!everywhere) problems.push(`${a}: ось \`${axis}\` (ADR-005) не объявлена в схеме`);
    }
    const opDef = j.$defs?.operationResponseDefinition;
    if (opDef?.properties) {
      const has = (k) => Object.prototype.hasOwnProperty.call(opDef.properties, k);
      if (has("version")) problems.push(`${a}: $defs.operationResponseDefinition объявляет \`version\` — по ADR-005 там modelEdition+revision`);
      for (const axis of ["modelEdition", "revision"]) if (!has(axis)) problems.push(`${a}: $defs.operationResponseDefinition не объявляет \`${axis}\``);
      notes.push(`${a}: operationResponse → ${Object.keys(opDef.properties).filter((k) => /version|modelEdition|revision/i.test(k)).join(", ")}`);
    }
    // publication.version — это версия снимка публикации, не наше поле документа: допустимо, фиксируем как заметку
    if (j.properties?.publication?.properties?.version) notes.push(`${a}: publication.version — версия снимка публикации (допустимо)`);
  }

  // ── 4: код клиента
  const files = fs.readdirSync(SRC_DIR).filter((f) => f.endsWith(".js"));
  let sendsExpectedRevision = 0;
  let sendsExpectedVersion = 0;
  let readsModelEdition = 0;
  const modelVersionUsers = [];
  for (const f of files) {
    const text = fs.readFileSync(path.join(SRC_DIR, f), "utf8");
    if (/expectedRevision\s*:/.test(text)) sendsExpectedRevision += 1;
    // expectedVersion как ОТПРАВЛЯЕМОЕ поле (двоеточие в объекте), а не как имя в деструктуризации legacy-документа
    for (const m of text.matchAll(/\bexpectedVersion\s*:/g)) { sendsExpectedVersion += 1; problems.push(`${f}: отправляется \`expectedVersion\` — по ADR-005 на записи только expectedRevision`); }
    if (/modelEdition/.test(text)) readsModelEdition += 1;
    if (/modelVersion/.test(text)) modelVersionUsers.push(f);
  }
  if (!sendsExpectedRevision) problems.push("клиент не отправляет `expectedRevision` (ADR-005 §4)");
  if (!readsModelEdition) problems.push("клиент не читает `modelEdition`");
  for (const f of modelVersionUsers) problems.push(`${f}: используется отменённое имя \`modelVersion\``);
  notes.push(`клиент: файлов с expectedRevision — ${sendsExpectedRevision}, с modelEdition — ${readsModelEdition}`);

  console.log(`canon-parity: схемы ${rel(SCHEMA_DIR)} | клиент ${SRC_DIR}`);
  for (const n of notes) console.log(`  · ${n}`);
  if (problems.length) {
    console.log(`\nРАСХОЖДЕНИЯ (${problems.length}):`);
    for (const p of problems) console.log(`  ✗ ${p}`);
    console.log("\ncanon-parity: PARITY НАРУШЕН — расхождения выше адресные (схема/поле или файл/поле)");
    process.exitCode = 1;
  } else {
    console.log("\ncanon-parity: PARITY СОБЛЮДЁН — канон и клиент называют оси одинаково");
    process.exitCode = 0;
  }
} catch (e) {
  console.error(`canon-parity: НЕ ПРОВЕРЕНО — ${e.message}`);
  process.exitCode = 2;
}
