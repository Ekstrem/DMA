/**
 * Снимок живого реестра BCC — источник демо-данных GitHub Pages (FE-011).
 *
 * src/data/bcc-snapshot.json — те же 14 документов, что на preview-стенде (fetchedAt в файле), без ключей
 * и URL стенда (удаляет `npm run snapshot`). Статический сайт не ходит в закрытый стенд — показывает снимок.
 * Форма — CanvasDetailResponse (4-query-api §3), маппинг в форму — тот же detailToBcState, что и в live.
 *
 * Режимы вкладки 0: live (Base URL + ключ в ⚙) → стенд; иначе → snapshot (14 реальных) + демо Chat
 * (существующий набор 5 вкладок, designId из fixture 3-command-api §3; помечен в карточке, не смешивается
 * с реальными). Метка источника: «snapshot · <fetchedAt> · 14».
 */
import snapshot from "../data/bcc-snapshot.json";

export const SNAPSHOT_META = { fetchedAt: snapshot.fetchedAt, count: snapshot.count, generatedFrom: snapshot.generatedFrom };
/** Пометка «снимок устарел» (@LM 23b5d075, @AR d49b4287): {reason, since} | null. Реестр показывает метку, статусы не выдаются за актуальные. */
export const SNAPSHOT_STALE = snapshot.stale && typeof snapshot.stale === "object" ? snapshot.stale : null;
export const SNAPSHOT_DOCUMENTS = snapshot.items;

/** Демо-набор 5 вкладок (demo-data.js) — единственный контекст, у которого есть Aggregate/Command/Query/MV. */
export const DEMO_CHAT = { id: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", designId: "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20", name: "Chat (демо 5 вкладок)", status: "Draft", version: 4, updatedAt: "2026-12-08T18:04:06Z", project: null, subdomain: null, demo: true };
export const isDemoItem = (item) => item?.demo === true || item?.designId === DEMO_CHAT.designId;

export function isSnapshotMode() {
  return !isLive();
}
// импорт избегаем цикла: live-режим определяется наличием Base URL и ключа в настройках
function isLive() {
  try {
    return Boolean(localStorage.getItem("bcApi.baseUrl") && localStorage.getItem("bcApi.apiKey"));
  } catch {
    return false;
  }
}

/** Карточка реестра из полного документа (CanvasListItem: только идентичность/отображение). */
function toListItem(d) {
  // FE-013: project и subdomain — на карточку (группировка ПРОЕКТ → СУБДОМЕН); classification — метка
  return {
    id: d.id, designId: d.designId, name: d.name, classification: d.classification, role: d.role,
    status: d.status, version: d.version, updatedAt: d.updatedAt,
    project: d.project ?? null,
    subdomain: d.subdomain ?? null,
  };
}

/** Реестр: фильтры q/status/designId как в контракте; total — полный. Сортировка updatedAt DESC. */
export function listSnapshot(params = {}) {
  const q = (params.q || "").toLowerCase();
  const all = [...SNAPSHOT_DOCUMENTS.map(toListItem), DEMO_CHAT].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const filtered = all.filter(
    (i) => (!q || i.name.toLowerCase().includes(q)) && (!params.status || i.status === params.status) && (!params.designId || i.designId === params.designId)
  );
  const page = Number(params.page) || 1;
  const pageSize = Number(params.pageSize) || 20;
  const start = (page - 1) * pageSize;
  return { items: filtered.slice(start, start + pageSize), total: filtered.length, page, pageSize };
}

/** Полный документ по id (404 если нет). Демо Chat отдаётся отдельно (registry-flow загружает 5 вкладок). */
export function getSnapshotCanvas(id) {
  if (id === DEMO_CHAT.id) return null; // демо обрабатывается в registry-flow через mockDocument
  const d = SNAPSHOT_DOCUMENTS.find((x) => x.id === id);
  return d ? d : undefined; // undefined → 404
}

/** Метка источника для экрана: «snapshot · 2026-12-10 · 14». */
export function snapshotLabel() {
  const raw = String(SNAPSHOT_META.fetchedAt || "");
  const day = raw.slice(0, 10);
  const time = raw.length >= 16 ? `${raw.slice(0, 16).replace("T", " ")}Z` : "";
  return `snapshot · ${time || day} · ${SNAPSHOT_META.count}`;
}
