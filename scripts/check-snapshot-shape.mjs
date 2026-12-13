#!/usr/bin/env node
/**
 * `npm run check:snapshot` — страж ФОРМАТА снимка реестра для ВНЕШНЕЙ публикации (@LM b50e52de, @DO d19f8652).
 *
 * Зачем отдельный скрипт: снимок `src/data/bcc-snapshot.json` теперь может коммитить НЕ @FE (cron/публикатор
 * @DO). Тест в vitest упадёт в CI, но публикатору нужен простой пред-пуш гейт без установки зависимостей:
 *   node scripts/check-snapshot-shape.mjs            → проверка файла в репозитории
 *   node scripts/check-snapshot-shape.mjs <path>     → проверка подготовленного файла
 * Коды: 0 — формат корректный; 1 — отклонён (перечислит причины); 2 — файла нет/не JSON.
 *
 * Контракт формата (совпадает с генераторами @FE и @DO):
 *   { fetchedAt: ISO с временем, count: number, total: number, items: [...], generatedFrom: string, byProject: object }
 *   у каждого item: id === designId, ключ project (null допустим), нет URL стенда и секретов.
 */
import fs from "node:fs";

const path = process.argv[2] || "src/data/bcc-snapshot.json";
if (!fs.existsSync(path)) { console.error(`snapshot-check: файла нет: ${path}`); process.exit(2); }
let snap;
try { snap = JSON.parse(fs.readFileSync(path, "utf8")); }
catch (e) { console.error(`snapshot-check: не JSON — ${e.message}`); process.exit(2); }

const errors = [];
if (typeof snap.fetchedAt !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(snap.fetchedAt)) {
  errors.push(`fetchedAt должен быть ISO с временем (сейчас: ${JSON.stringify(snap.fetchedAt)}) — иначе UI не покажет «снимок от <ts>»`);
}
if (!Array.isArray(snap.items)) errors.push("items должен быть массивом");
else {
  if (snap.count !== snap.items.length) errors.push(`count (${snap.count}) ≠ items.length (${snap.items.length})`);
  if (typeof snap.total === "number" && snap.total < snap.items.length) errors.push(`total (${snap.total}) меньше items.length (${snap.items.length})`);
  if (snap.items.length <= 50) errors.push(`документов ${snap.items.length} ≤ 50 — похоже на обрезанный снимок (история «21 документ»)`);
  // Требуем КЛЮЧ `project` (значение null допустимо): его отсутствие — признак ошибки генератора, когда все
  // документы схлопываются в одну группу «Проект не указан» (так уже было с detail-ответом). `subdomain` НЕ
  // требуем: маппер читает `d.subdomain ?? null`, отсутствие ключа безопасно, а @LM 14058f28/d9ddc657 отменил
  // это требование — формат определяет страж и клиент, а лишние поля допустимы и игнорируются.
  const bad = snap.items.filter((d) => !d || !d.id || d.id !== d.designId || !("project" in d));
  if (bad.length) errors.push(`документов без id=designId или без ключа project: ${bad.length} (первый: ${bad[0]?.name ?? bad[0]?.id ?? "?"})`);
}
const text = JSON.stringify(snap);
if (/ts\.net/i.test(text)) errors.push("в снимке найден URL стенда (ts.net) — в репозиторий нельзя");
if (/(api[-_]?key|authorization|bearer|token)\s*[:=]\s*"?[A-Za-z0-9_.-]{16,}/i.test(text)) errors.push("в снимке найдено значение, похожее на секрет");

if (errors.length) {
  console.error(`snapshot-check: ОТКЛОНЁН (${path}):\n  - ${errors.join("\n  - ")}`);
  process.exit(1);
}
const byProject = snap.items.reduce((acc, d) => { const k = d.project ?? "(не указан)"; acc[k] = (acc[k] ?? 0) + 1; return acc; }, {});
const active = snap.items.filter((d) => d.status !== "Deprecated").length;
console.log(`snapshot-check: OK — fetchedAt ${snap.fetchedAt} | записей ${snap.items.length} | активных ${active}`);
console.log(`  по проектам: ${JSON.stringify(byProject)}`);
process.exit(0);
