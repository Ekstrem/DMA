/**
 * Источник данных реестра и документа BCC (DMA, вкладки 0 и 1).
 *
 * Контракты (@AR, единственный источник DTO):
 *   4-query-api.md §3   GET /api/v1/bounded-contexts?designId=&status=&q=&page=&pageSize= → CanvasListResponse
 *                       GET /api/v1/bounded-contexts/{id}                                 → CanvasDetailResponse
 *   3-command-api.md §4 маппинг полей initBC ↔ API (только по этой таблице, без fallback)
 *   preview-slice-bcc.md: preview stand — только GET; write не вызывается.
 *
 * Транспорт: Gravitee, ключ — заголовок X-Gravitee-Api-Key, Base URL — из настроек клиента
 * (localStorage bcApi.baseUrl) и УЖЕ включает `/api/v1/bounded-contexts` (контекстный путь шлюза).
 * Пока Base URL/ключ не заданы — мок-источник в форме контракта (демо Chat), UI доступен без стенда.
 */

import { demoBc } from "./demo-data";

const DEFAULT_BASE = "http://localhost:5000";

/** localStorage недоступен (node/тесты/SSR) → null. */
function storageGet(key) {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

/* ── Настройки клиента ─────────────────────────────────────────── */

export const SETTINGS_KEYS = { baseUrl: "bcApi.baseUrl", apiKey: "bcApi.apiKey" };

export function getSettings() {
  return {
    baseUrl: (storageGet(SETTINGS_KEYS.baseUrl) || DEFAULT_BASE).replace(/\/+$/, ""),
    apiKey: storageGet(SETTINGS_KEYS.apiKey) || "",
  };
}

export function setSettings({ baseUrl, apiKey }) {
  if (baseUrl !== undefined) localStorage.setItem(SETTINGS_KEYS.baseUrl, baseUrl.trim().replace(/\/+$/, ""));
  if (apiKey !== undefined) localStorage.setItem(SETTINGS_KEYS.apiKey, apiKey.trim());
}

/** Реальный режим: задан Base URL И ключ. Иначе — мок. */
export function isLiveMode() {
  const s = getSettings();
  return Boolean(s.baseUrl && s.apiKey && s.baseUrl !== DEFAULT_BASE);
}

/* ── Ошибка API с кодом (401/403/404/5xx различаются по смыслу) ── */

export class RegistryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function getJson(path) {
  const { baseUrl, apiKey } = getSettings();
  const headers = { Accept: "application/json", "X-Gravitee-Api-Key": apiKey };
  let res;
  try {
    res = await fetch(`${baseUrl}${path}`, { method: "GET", headers });
  } catch (e) {
    throw new RegistryError(0, `Шлюз недоступен: ${e.message}`);
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = err.title || err.detail || err.message || `HTTP ${res.status}`;
    throw new RegistryError(res.status, msg);
  }
  return res.json();
}

/* ── Маппинг CanvasDetailResponse → initBC (3-command-api §4) ─── */

const CLASSIFICATION_REV = { Core: "core", Supporting: "supporting", Generic: "generic" };
const ROLE_REV = { Execution: "execution", Gateway: "gateway", Analysis: "analysis" };
const INTEGRATION_REV = {
  SharedKernel: "SharedKernel",
  Partnership: "Partners",
  CustomerSupplier: "ClientSuppliers",
  Conformist: "Conformist",
  AnticorruptionLayer: "AntiCorruptionLayer",
  OpenHostService: "OpenHostService",
  PublishedLanguage: "PublishedLanguage",
  SeparateWays: "SeparateWays",
};

/** Неизвестное значение НЕ подменяется default: остаётся как есть, чтобы было видно (контракт: без fallback). */
export function detailToBcState(d) {
  const uid = () => Math.random().toString(36).slice(2, 9);
  return {
    _apiId: d.id,
    _apiVersion: d.version,
    _designId: d.designId,
    _apiStatus: d.status,
    name: d.name ?? "",
    purpose: d.purpose ?? "",
    classification: CLASSIFICATION_REV[d.classification] ?? d.classification ?? "",
    role: ROLE_REV[d.role] ?? d.role ?? "",
    inbound: (d.inbound ?? []).map((r) => ({ _id: uid(), who: r.who ?? "", what: r.what ?? "", format: r.format ?? "" })),
    outbound: (d.outbound ?? []).map((r) => ({ _id: uid(), whom: r.whom ?? "", what: r.what ?? "", format: r.format ?? "" })),
    language: (d.language ?? []).map((t) => ({ _id: uid(), term: t.term ?? "", definition: t.definition ?? "" })),
    decisions: (d.decisions ?? []).map((x) => ({ _id: uid(), text: x.text ?? "" })),
    assumptions: (d.assumptions ?? []).map((x) => ({ _id: uid(), text: x.text ?? "" })),
    dependencies: (d.relationships ?? []).map((r) => ({
      _id: uid(),
      context: r.targetContext ?? "",
      type: INTEGRATION_REV[r.pattern] ?? r.pattern ?? "",
    })),
  };
}

/* ── Мок-источник (форма контракта) ───────────────────────────── */

const DESIGN_ID_DEMO_CHAT = "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20"; // fixture design из 3-command-api.md §3
const DESIGN_ID_DEMO_SUPPORT = "3f4b1c2d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"; // fixture design из 4-query-api.md §3

const MOCK_ITEMS = [
  { id: DESIGN_ID_DEMO_CHAT, designId: DESIGN_ID_DEMO_CHAT, name: "Chat", classification: "Core", role: "Execution", status: "Draft", version: 4, updatedAt: "2026-12-08T18:04:06Z" },
  { id: DESIGN_ID_DEMO_SUPPORT, designId: DESIGN_ID_DEMO_SUPPORT, name: "Support", classification: "Supporting", role: "Execution", status: "Published", version: 2, updatedAt: "2026-12-07T10:00:00Z" },
];

export function mockRegistry() {
  return MOCK_ITEMS;
}

/** Мок-документ: только для демо-дизайна Chat (live-режим не использует). */
export function mockDocument(item) {
  if (item.designId === DESIGN_ID_DEMO_CHAT) return demoBc();
  return undefined;
}

function mockListCanvases(params = {}) {
  const q = (params.q || "").toLowerCase();
  const status = params.status || "";
  const designId = params.designId || "";
  const filtered = MOCK_ITEMS.filter(
    (i) => (!q || i.name.toLowerCase().includes(q)) && (!status || i.status === status) && (!designId || i.designId === designId)
  );
  const page = Number(params.page) || 1;
  const pageSize = Number(params.pageSize) || 20;
  const start = (page - 1) * pageSize;
  return Promise.resolve({ items: filtered.slice(start, start + pageSize), total: filtered.length, page, pageSize });
}

function mockGetCanvas(id) {
  const item = MOCK_ITEMS.find((i) => i.id === id);
  if (!item) return Promise.reject(new RegistryError(404, "Документ не найден"));
  const doc = mockDocument(item);
  return Promise.resolve(
    doc
      ? { id: item.id, designId: item.designId, ...doc, classification: item.classification, role: item.role, status: item.status, version: item.version, relationships: (doc.dependencies || []).map((d) => ({ targetContext: d.context, pattern: d.type })) }
      : { id: item.id, designId: item.designId, name: item.name, purpose: "", classification: item.classification, role: item.role, status: item.status, version: item.version, inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [] }
  );
}

/* ── Публичный API ────────────────────────────────────────────── */

/*
 * Base URL — это УЖЕ префикс реестра `/api/v1/bounded-contexts` (так его выдаёт @DO: контекстный
 * путь шлюза включён). Поэтому: список → `{base}?query`, документ → `{base}/{id}`. Путь не добавляем.
 */

/** Реестр: live → GET {base}?…, иначе мок. Форма CanvasListResponse в обоих режимах. */
export async function listCanvases(params = {}) {
  if (!isLiveMode()) return mockListCanvases(params);
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")
  ).toString();
  return getJson(qs ? `?${qs}` : "");
}

/** Документ: live → GET {base}/{id}; в мок-режиме — демо Chat. Start не вызывается. */
export async function getCanvas(id) {
  return isLiveMode() ? getJson(`/${encodeURIComponent(id)}`) : mockGetCanvas(id);
}
