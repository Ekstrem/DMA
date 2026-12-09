/**
 * Источник данных реестра контекстов (вкладка 0 DMA).
 *
 * Контракт: Loop/docs/arch/design/bounded-context-canvas/4-query-api.md (rev 0.3)
 *   GET /api/v1/bounded-contexts?designId=&status=&q=&page=&pageSize= → CanvasListResponse
 *   { items: CanvasListItem[], total, page, pageSize }
 *   CanvasListItem = { id, designId, name, classification, role, status, version, updatedAt }
 *
 * Режим preview (вердикт @AR, preview-slice-bcc.md): только GET через Gravitee, write не вызывается.
 * Пока Base URL не задан (нет ключа bcApi.baseUrl в localStorage) — источник моковый, в форме
 * контракта. Как только @DO выдаст Base URL и ключ, компонент не меняется — меняется транспорт.
 */

import { demoBc } from "./demo-data";

export const REGISTRY_BASE_URL_KEY = "bcApi.baseUrl";
const DEFAULT_BASE = "http://localhost:5000";

/** localStorage недоступен (node/тесты/SSR) → null = мок-режим. */
function storageGet(key) {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

export function getRegistryBaseUrl() {
  return (storageGet(REGISTRY_BASE_URL_KEY) || DEFAULT_BASE).replace(/\/+$/, "");
}

/** true, пока @DO не выдал Base URL/ключ — источник моковый. */
export function isMockSource() {
  return !storageGet(REGISTRY_BASE_URL_KEY);
}

/* ── Мок в форме контракта ─────────────────────────────────────── */

const DESIGN_ID_DEMO_CHAT = "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20"; // fixture design из 3-command-api.md §3
const DESIGN_ID_DEMO_SUPPORT = "3f4b1c2d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"; // fixture design из 4-query-api.md §3

const MOCK_ITEMS = [
  {
    id: DESIGN_ID_DEMO_CHAT,
    designId: DESIGN_ID_DEMO_CHAT,
    name: "Chat",
    classification: "Core",
    role: "Execution",
    status: "Draft",
    version: 4,
    updatedAt: "2026-12-08T18:04:06Z",
  },
  {
    id: DESIGN_ID_DEMO_SUPPORT,
    designId: DESIGN_ID_DEMO_SUPPORT,
    name: "Support",
    classification: "Supporting",
    role: "Execution",
    status: "Published",
    version: 2,
    updatedAt: "2026-12-07T10:00:00Z",
  },
];

export function mockRegistry() {
  return MOCK_ITEMS;
}

/** Мок-документ по designId: demo Chat, остальные — пустой канвас с именем. */
export function mockDocument(item) {
  if (item.designId === DESIGN_ID_DEMO_CHAT) return demoBc();
  return undefined;
}

function mockListCanvases(params = {}) {
  const q = (params.q || "").toLowerCase();
  const status = params.status || "";
  const designId = params.designId || "";
  const filtered = MOCK_ITEMS.filter(
    (i) =>
      (!q || i.name.toLowerCase().includes(q)) &&
      (!status || i.status === status) &&
      (!designId || i.designId === designId)
  );
  const page = Number(params.page) || 1;
  const pageSize = Number(params.pageSize) || 20;
  const start = (page - 1) * pageSize;
  return Promise.resolve({
    items: filtered.slice(start, start + pageSize),
    total: filtered.length,
    page,
    pageSize,
  });
}

/* ── Транспорт: реальный GET через Gravitee ────────────────────── */

export class RegistryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function fetchListCanvases(params = {}) {
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")
  ).toString();
  const url = `${getRegistryBaseUrl()}/api/v1/bounded-contexts${qs ? "?" + qs : ""}`;
  const headers = { Accept: "application/json" };
  const apiKey = storageGet("bcApi.apiKey");
  if (apiKey) headers["X-Gravitee-Api-Key"] = apiKey;
  let res;
  try {
    res = await fetch(url, { method: "GET", headers });
  } catch (e) {
    throw new RegistryError(0, `Сеть недоступна: ${e.message}`);
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new RegistryError(res.status, err.title || err.detail || err.message || `HTTP ${res.status}`);
  }
  return res.json();
}

/** Единая точка: мок до Base URL, реальный GET после. */
export async function listCanvases(params = {}) {
  return isMockSource() ? mockListCanvases(params) : fetchListCanvases(params);
}
