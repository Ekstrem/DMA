#!/usr/bin/env node
/**
 * `npm run snapshot` — обновить демо-данные GitHub Pages из снимка живого реестра BCC (FE-011).
 *
 * Читает:  ../Loop/docs/arch/design/migration/snapshot/bcc-registry.snapshot.json
 *          ( Loop — общее дерево на main; если его нет — ../Loop-fe, свой worktree )
 * Пишет:   src/data/bcc-snapshot.json  — те же документы, что на preview-стенде, БЕЗ ключей и URL стенда.
 *
 * Снимок загружает @AR с preview-стенда (GET-only). Ключа в нём нет; поле `source` содержит URL стенда —
 * он удаляется здесь (критерий FE-011: grep по ts.net в репозитории пуст). Ручное копирование не нужно.
 * Валидация: форма CanvasDetailResponse × count, designId уникальны, id = designId — иначе выход 1.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DMA = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const CANDIDATES = [
  path.resolve(DMA, "..", "Loop", "docs/arch/design/migration/snapshot/bcc-registry.snapshot.json"),
  path.resolve(DMA, "..", "Loop-fe", "docs/arch/design/migration/snapshot/bcc-registry.snapshot.json"),
];
const OUT = path.resolve(DMA, "src/data/bcc-snapshot.json");

const REQUIRED_DOC_FIELDS = ["id", "designId", "name", "status", "version", "inbound", "outbound", "language", "decisions", "assumptions", "relationships"];
const FORBIDDEN_HOST = /ts\.net/i;

const src = CANDIDATES.find((p) => fs.existsSync(p));
if (!src) {
  console.error(`snapshot: файл снимка не найден. Ожидался один из:\n  ${CANDIDATES.join("\n  ")}`);
  process.exit(1);
}

const raw = fs.readFileSync(src, "utf8");
const snap = JSON.parse(raw);

// --- валидация формы (контракт 4-query-api §3: CanvasDetailResponse) ---
const errors = [];
const items = Array.isArray(snap.items) ? snap.items : null;
if (!items) errors.push("items: ожидался массив");
if (snap.count !== (items || []).length) errors.push(`count (${snap.count}) ≠ items.length (${(items || []).length})`);
const seen = new Set();
(items || []).forEach((d, i) => {
  for (const k of REQUIRED_DOC_FIELDS) if (!(k in d)) errors.push(`items[${i}] (${d?.name ?? "?"}): нет поля ${k}`);
  if (d.id !== d.designId) errors.push(`items[${i}] (${d.name}): id ≠ designId`);
  if (seen.has(d.designId)) errors.push(`items[${i}] (${d.name}): duplicate designId ${d.designId}`);
  seen.add(d.designId);
  if (d.sourceFields === null) errors.push(`items[${i}] (${d.name}): sourceFields null (контракт: null — нет)`);
});

// --- вычищаем URL стенда; проверяем, что ничего чувствительного не остаётся ---
delete snap.source;
const cleaned = JSON.stringify(snap);
const leaks = cleaned.match(new RegExp(FORBIDDEN_HOST.source, "gi")) || [];
if (leaks.length) errors.push(`в снимке остался URL стенда (${leaks.length} вхождений ts.net) — проверь содержимое`);
if (/gravitee|api[-_]?key|authorization/i.test(cleaned)) errors.push("в снимке найден ключ/заголовок авторизации");

if (errors.length) {
  console.error(`snapshot: отклонён (${src}):\n  - ${errors.join("\n  - ")}`);
  process.exit(1);
}

// --- пишем: компактный JSON + метаданные, детерминированно (stable key order) ---
const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);
const out = stable({ ...snap, generatedFrom: path.basename(src) });
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out) + "\n", "utf8");

console.log(`snapshot: ${items.length} документов → ${path.relative(DMA, OUT)} (fetchedAt ${snap.fetchedAt}, URL стенда удалён, ключей нет)`);
