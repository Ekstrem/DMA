#!/usr/bin/env node
/**
 * `npm run check:snapshot-parity` — сверка ДВУХ путей публикации снимка (@LM b55fe463/@DO e8d64254).
 *
 * Контекст: снимок BCC сейчас может прийти двумя путями — `npm run snapshot` (из Loop-снимка) и
 * `publish-snapshot.py` @DO (из живого реестра). Два пути = два источника правды, и расхождение между ними
 * видно только глазами. Прибор сравнивает СОСТАВ, а не байты: `fetchedAt` у путей разный по определению,
 * а набор `designId` + их статусы обязан совпадать.
 *
 * Использование:
 *   node scripts/check-snapshot-parity.mjs <candidate.json> [target.json]
 *   target по умолчанию — src/data/bcc-snapshot.json
 *
 * Коды: 0 — состав совпал; 1 — расхождение (перечислит, чем именно); 2 — файл не читается/не JSON.
 */
import fs from "node:fs";

const [candidatePath, targetPath = "src/data/bcc-snapshot.json"] = process.argv.slice(2);

if (!candidatePath) {
  console.error("check-snapshot-parity: укажи файл-кандидат: node scripts/check-snapshot-parity.mjs <file.json> [target.json]");
  process.exit(2);
}

const read = (p) => {
  if (!fs.existsSync(p)) { console.error(`check-snapshot-parity: файла нет: ${p}`); process.exit(2); }
  try { return JSON.parse(fs.readFileSync(p, "utf8")); }
  catch (e) { console.error(`check-snapshot-parity: ${p} — не JSON (${e.message})`); process.exit(2); }
};

const a = read(candidatePath);
const b = read(targetPath);
const itemsOf = (s) => (Array.isArray(s?.items) ? s.items : []);
const A = itemsOf(a);
const B = itemsOf(b);

const keyOf = (d) => d?.designId ?? d?.id ?? d?.aggregateName ?? d?.commandApiId ?? d?.materializedViewId ?? "";
const map = (list) => new Map(list.map((d) => [keyOf(d), String(d?.status ?? "")]));

const ma = map(A);
const mb = map(B);

const onlyA = [...ma.keys()].filter((k) => !mb.has(k));
const onlyB = [...mb.keys()].filter((k) => !ma.has(k));
const statusDiff = [...ma.entries()].filter(([k, s]) => mb.has(k) && mb.get(k) !== s).map(([k, s]) => `${k}: ${s} ≠ ${mb.get(k)}`);

const problems = [];
if (onlyA.length) problems.push(`есть в кандидате, нет в целе: ${onlyA.length} (например ${onlyA[0]})`);
if (onlyB.length) problems.push(`есть в целе, нет в кандидате: ${onlyB.length} (например ${onlyB[0]})`);
if (statusDiff.length) problems.push(`расхождение статусов: ${statusDiff.length} (например ${statusDiff[0]})`);

const summary = {
  candidate: { file: candidatePath, count: A.length, fetchedAt: a?.fetchedAt ?? null },
  target: { file: targetPath, count: B.length, fetchedAt: b?.fetchedAt ?? null },
};

if (problems.length) {
  console.error(`check-snapshot-parity: СОСТАВ РАЗОШЁЛСЯ — ${candidatePath} ≠ ${targetPath}`);
  console.error(`  кандидат: ${A.length} элементов, fetchedAt ${summary.candidate.fetchedAt}`);
  console.error(`  цель:     ${B.length} элементов, fetchedAt ${summary.target.fetchedAt}`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}

console.log(
  `check-snapshot-parity: OK — состав совпал (${A.length} элементов, ${ma.size} ключей); ` +
    `fetchedAt кандидат ${summary.candidate.fetchedAt} / цель ${summary.target.fetchedAt} — это НЕ сравнивается`
);
process.exit(0);
