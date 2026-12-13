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
import { listSnapshot, getSnapshotCanvas } from "./snapshot-api";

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
    baseUrl: (storageGet(SETTINGS_KEYS.baseUrl) || "").trim().replace(/\/+$/, ""),
    apiKey: (storageGet(SETTINGS_KEYS.apiKey) || "").trim(),
  };
}

export function setSettings({ baseUrl, apiKey }) {
  if (baseUrl !== undefined) localStorage.setItem(SETTINGS_KEYS.baseUrl, baseUrl.trim().replace(/\/+$/, ""));
  if (apiKey !== undefined) localStorage.setItem(SETTINGS_KEYS.apiKey, apiKey.trim());
}

/** Live-режим: задан Base URL (полный, до /api/v1/bounded-contexts) И ключ. Иначе — демо-мок; дефолтного хоста нет. */
export function isLiveMode() {
  const s = getSettings();
  return Boolean(s.baseUrl && s.apiKey);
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

/* ── Доступность записи (FE-001 этап 2): спрашиваем ШЛЮЗ, а не угадываем ────────────
 * Preview-стенд был GET-only (FE-007) — клиент блокировал write плашкой. После открытия
 * write-маршрутов (DO-002) тот же клиент должен писать, не меняя интерфейс.
 *
 * Признак — ПРОБНЫЙ POST с заведомо неполным телом `{}`: сервис отвечает 400 на валидации,
 * ничего не создавая. 400/409/422/2xx ⇒ запрос дошёл до сервиса (write открыт);
 * 401/403 ⇒ нет доступа; 404/405/501 ⇒ write закрыт шлюзом.
 *
 * Почему не preflight OPTIONS: `Access-Control-Allow-Methods` не входит в CORS-safelist и не
 * экспонируется шлюзом (Expose-Headers: content-type, www-authenticate) — из браузера JS его
 * не видит, OPTIONS-probe всегда давал false. Проверено на живом стенде 2026-12-10.
 * Кэш на сессию: один запрос, не на каждое действие. force=true — перепроверить.
 */

let writeSupportCache = null;

/** true — шлюз принимает POST (write открыт); false — только чтение. Не-live режим → false. */
export async function probeWriteSupport({ force = false } = {}) {
  if (!isLiveMode()) return false;
  if (writeSupportCache !== null && !force) return writeSupportCache;
  const { baseUrl, apiKey } = getSettings();
  try {
    // ПРОБА ЗАПИСИ — ПОМЕЧЕННАЯ (@LM 0edbdd3b, @AR e684a613): это НЕ действие пользователя.
    // Зачем: UI должен знать, доступна ли запись на крае, не создавая документов. Пустое тело даёт
    // валидационный 400 («missing field designId») — это и есть признак «write доступен», документ не создаётся.
    // Заголовок X-DTF-Probe позволяет отделить пробу от настоящих 4xx пользователя при чтении журнала края:
    // в контракте (expected-detail-matrix §6) она объявлена как «проба клиента».
    const res = await fetch(baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-Gravitee-Api-Key": apiKey,
        "X-DTF-Probe": "write-support",
      },
      // ДВЕ подписи (@LM dfaff7b1, @AR 8d78bf57): тело видно в журналах тел, заголовок — машинный фильтр.
      // Сервер ответит 400 «unknown field probe» — это ожидаемый признак «write доступен», документ не создаётся.
      body: JSON.stringify({ probe: "write-support" }),
    });
    writeSupportCache = [200, 201, 400, 409, 422].includes(res.status);
  } catch {
    writeSupportCache = false; // сеть/CORS недоступны — считаем read-only, не роняем UI
  }
  return writeSupportCache;
}

/** Сбросить кэш (тесты, смена Base URL). */
export function resetWriteSupportCache() {
  writeSupportCache = null;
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

/** Поле владельца модели из документа: top-level (если сервис его отдаёт) → sourceFields → «». Только строка. */
function pickSourceString(d, key) {
  const top = d?.[key];
  if (typeof top === "string") return top;
  const sf = d?.sourceFields?.[key];
  return typeof sf === "string" ? sf : "";
}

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
    // FE-021: поля владельца читаются из sourceFields (канон b28dc4f/f872429a: в CanvasDetailResponse
    // они в sourceFields; канонического top-level поля может не быть). Только строка; иначе «не указан».
    project: pickSourceString(d, "project"),
    subdomain: pickSourceString(d, "subdomain"),
    // исходные значения полей владельца — для гейта Save до шестого SHA (bcSaveBlockers): правка vs «не трогал»
    _ownerOriginal: { project: pickSourceString(d, "project"), subdomain: pickSourceString(d, "subdomain") },
    // Сервис ЗАМЕНЯЕТ sourceFields целиком (dto.rs: source_fields: self.source_fields), без слияния.
    // Чтобы правка project не уничтожила миграционные ключи (migration.*, sourceText), форма несёт
    // исходный map целиком; bcStateToDocument накладывает на него правки владельца.
    _sourceFields: d.sourceFields && typeof d.sourceFields === "object" && !Array.isArray(d.sourceFields) ? { ...d.sourceFields } : null,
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

/* ── Демо-набор 5 вкладок (Chat) — для registry-flow; реестр без live-режима идёт в снимок (FE-011) ── */

const DESIGN_ID_DEMO_CHAT = "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20"; // fixture design из 3-command-api.md §3

/** Демо-документ BCC для Chat (существующий набор 5 вкладок). Реальные документы приходят из снимка/live. */
export function mockDocument(item) {
  if (item.designId === DESIGN_ID_DEMO_CHAT) return demoBc();
  return undefined;
}

/* ── Публичный API ────────────────────────────────────────────── */

/*
 * Base URL — это УЖЕ префикс реестра `/api/v1/bounded-contexts` (так его выдаёт @DO: контекстный
 * путь шлюза включён). Поэтому: список → `{base}?query`, документ → `{base}/{id}`. Путь не добавляем.
 * Без live-режима — снимок живого реестра (FE-011): те же документы, что на стенде, без сети и ключей.
 */

/** Реестр: live → GET {base}?…, иначе снимок + демо Chat. Форма CanvasListResponse в обоих режимах. */
export async function listCanvases(params = {}) {
  // ДЕФЕКТ 2026-12-13 (@AR cc7f8a88, витрина): владелец не видел банк и шоп. Причина НЕ в пагинации
  // сервиса (живой API отдаёт всё), а в СНИМКЕ: src/data/bcc-snapshot.json содержал 21 документ без
  // CreditBank/EShop, а режим снимка к тому же пагинировал и НЕ дочитывал страницы (цикл был только в
  // live-ветке). Итог: витрина показывала первые 50 из 105 и группы были обрезаны (Chat 2 вместо 24).
  // Поэтому дочитывание теперь ОБЩЕЕ для обоих режимов.
  if (!isLiveMode()) {
    const first = listSnapshot(params);
    // Явная пагинация (page/pageSize в параметрах) — контрактный вызов, отдаём ровно запрошенную
    // страницу. Витрина зовёт БЕЗ этих параметров и получает весь отфильтрованный реестр: сначала
    // узнаём total «пробной» страницей, затем одним вызовом берём всё (снимок локальный — сеть не нужна).
    const wantsPaging = params.page !== undefined || params.pageSize !== undefined;
    if (wantsPaging) return first;
    const total = Number(first?.total ?? (first?.items?.length ?? 0));
    const all = listSnapshot({ ...params, page: 1, pageSize: Math.max(total, 1) });
    return { ...all, page: 1 };
  }
  const qs = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== "")
  ).toString();
  // ДЕФЕКТ 2026-12-12 (найден при закрытии FE-021): реестр дочитывался ТОЛЬКО первой страницей
  // (pageSize 50 из UI, дефолт сервиса 20). При 75 документах пользователь видел «Всего: 75» и четверть
  // списка; документы дальше границы (например «Доска») в DOM отсутствовали, а счётчики групп считались
  // от обрезанного списка и ЛГАЛИ. Жёсткое pageSize — мина замедленного действия: реестр растёт.
  // Решение: дочитывать страницы, пока не набран total (защита от бесконечного цикла — по total).
  let list = await getJson(qs ? `?${qs}` : "");
  const total = Number.isFinite(Number(list?.total)) ? Number(list.total) : (list?.items?.length ?? 0);
  let items = Array.isArray(list?.items) ? list.items : [];
  let page = Number(list?.page ?? 1);
  const size = Number(list?.pageSize ?? items?.length ?? 20) || 20;
  // qs — СТРОКА запроса: для следующей страницы разбираем её заново (Object.fromEntries(qs) по строке
  // бросает «Iterator value is not an entry object» — поймано тестом registry-pagination).
  const baseParams = Object.fromEntries(new URLSearchParams(qs));
  for (let guard = 0; items.length < total && guard < 200; guard++) {
    page += 1;
    const next = await getJson(`?${new URLSearchParams({ ...baseParams, page, pageSize: size }).toString()}`);
    const chunk = Array.isArray(next?.items) ? next.items : [];
    if (chunk.length === 0) break; // сервис не отдал больше — не крутиться
    items = items.concat(chunk);
    list = { ...list, ...next, items };
  }
  list = { ...list, items, page: 1 };
  // Канон b28dc4f: в CanvasListItem (read-side) присутствуют project и subdomain — «чтобы клиент не
  // дочитывал детали карточек ради группировки». Но это КАНОН-ДОКУМЕНТ: сервис на 0fff904 этого поля ещё
  // не отдаёт (CanvasListItem: id, designId, name, classification, role, status, version, updatedAt), стенд
  // отдаёт то же. Поэтому: карточка, где список УЖЕ отдал оба поля, не дочитывается; остальные — дочитываются
  // (обход временный и снимается сам, когда сервис начнёт отдавать поля). Проект до 6-го SHA лежит в
  // sourceFields.project миграции — читаем и оттуда. Нет ни там, ни там → «Проект не указан», не выдумываем.
  // Ошибка дочтения одной карточки не роняет реестр.
  // items уже собран ДОЧИТЫВАНИЕМ страниц выше — второй раз не объявляем (иначе SyntaxError).
  const fromList = (it, k) => {
    const v = it?.[k];
    return typeof v === "string" ? v : v === null ? null : undefined;
  };
  // ДОЧТЕНИЕ detail: (1) если список не отдал project/subdomain; (2) для probe-подобных ИМЁН — чтобы увидеть
  // метку sourceFields["probe.reuse"] и показать объявленные фикстуры отдельно в подписи (@AR ced25c7d).
  // Второе условие дёшево: проб единицы, а без него фикстуры считались бы продуктами.
  const PROBE_LIKE = /probe/i;
  const detailOf = async (it) =>
    fromList(it, "project") !== undefined && fromList(it, "subdomain") !== undefined && !PROBE_LIKE.test(String(it.name ?? it.contextName ?? ""))
      ? null
      : getJson(`/${encodeURIComponent(it.id)}`).catch(() => null);
  const details = await Promise.all(items.map(detailOf));
  const detailCount = details.filter((d) => d !== null).length;
  if (typeof window !== "undefined") {
    // диагностика: сколько карточек потребовалось дочитать (0 = сервис отдаёт поля сам)
    window.__registryDetailFetches = detailCount;
  }
  const sourceField = (d, k) => (typeof d?.sourceFields?.[k] === "string" ? d.sourceFields[k] : undefined);
  const pick = (it, d, k) => {
    const fromIt = fromList(it, k);
    if (fromIt !== undefined) return fromIt;
    const fromDoc = d?.[k];
    if (typeof fromDoc === "string" || fromDoc === null) return fromDoc;
    return sourceField(d, k);
  };
  return {
    ...list,
    detailFetches: detailCount,
    items: items.map((it, i) => {
      const project = pick(it, details[i], "project");
      const subdomain = pick(it, details[i], "subdomain");
      return {
        ...it,
        ...(project !== undefined ? { project } : {}),
        ...(subdomain !== undefined ? { subdomain } : {}),
        // метка данных для витрины (@AR ced25c7d): без неё объявленные reuse-фикстуры приборов
        // неотличимы от продуктов, и «активных N» читается как «N продуктов».
        ...(details[i]?.sourceFields && typeof details[i].sourceFields === "object" && !Array.isArray(details[i].sourceFields)
          ? { _sourceFields: { ...details[i].sourceFields } }
          : {}),
      };
    }),
  };
}

/** Документ: live → GET {base}/{id}; иначе снимок (демо Chat — через registry-flow/mockDocument). Start не вызывается. */
export async function getCanvas(id) {
  if (isLiveMode()) return getJson(`/${encodeURIComponent(id)}`);
  const d = getSnapshotCanvas(id);
  if (d === undefined) throw new RegistryError(404, "Документ не найден");
  return d;
}
