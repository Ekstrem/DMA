const KINDS = {
  bcc: { path: "/api/v1/bounded-contexts", idField: "boundedContextId" },
  adc: { path: "/api/v1/aggregate-designs", idField: "aggregateDesignId" },
  cmd: { path: "/api/v1/command-apis", idField: "commandApiId", versioned: true },
  qry: { path: "/api/v1/query-apis", idField: "queryApiId", versioned: true },
  mv: { path: "/api/v1/materialized-views", idField: "materializedViewId" },
};
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const API_VERSION = /^(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}$/;
const PAGE_SIZE = 50;
const MAX_PAGES = 200;
const DETAIL_WORKERS = 4;
const REQUEST_TIMEOUT_MS = 15_000;

export class LiveReadError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

const isId = (value) => typeof value === "string" && ID.test(value) && /[1-9a-f]/.test(value);
const kindLabel = (kind) => kind === "adc" ? "Агрегат" : kind.toUpperCase();
const hasText = (value) => typeof value === "string" && value.trim().length > 0;

function contract(kind) {
  if (typeof kind !== "string" || !Object.hasOwn(KINDS, kind)) throw new LiveReadError("Неизвестный вид документа.");
  return KINDS[kind];
}

export function collection(kind) {
  return contract(kind).path;
}

export function httpsOrigin(apiOrigin) {
  // Only a bare HTTPS origin, never user info, a normalized path, query or fragment.
  if (typeof apiOrigin !== "string" || !/^https:\/\/[^@/?#\\\s]+\/?$/i.test(apiOrigin)) return null;
  try { return new URL(apiOrigin).origin; }
  catch { return null; }
}

/** Only BCC has two permitted spellings. Never substitute designId or a stream ID. */
export function documentId(kind, doc) {
  const { idField } = contract(kind);
  const id = kind === "bcc" && doc?.id !== undefined ? doc.id : doc?.[idField];
  if (!isId(id) || (doc[idField] !== undefined && doc[idField] !== id)) {
    throw new LiveReadError(`${kindLabel(kind)}: неверный или неоднозначный идентификатор документа.`);
  }
  return id;
}

function checkRef(kind, ref) {
  const { versioned } = contract(kind);
  if (!isId(ref?.id) || !isId(ref.designId)) throw new LiveReadError(`${kindLabel(kind)}: некорректная ссылка на документ.`);
  if (versioned && (typeof ref.apiVersion !== "string" || !API_VERSION.test(ref.apiVersion))) {
    throw new LiveReadError(`${kindLabel(kind)}: нужна точная версия API (apiVersion).`);
  }
}

function projectOf(kind, detail) {
  const project = detail?.sourceFields?.project;
  if (!hasText(project) || (detail.project !== undefined && detail.project !== project)) {
    throw new LiveReadError(`${kindLabel(kind)}: проект документа не указан или противоречит sourceFields.project.`);
  }
  return project;
}

function contextProject(kind, bcc) {
  contract(kind);
  if (kind === "bcc" || !isId(bcc?.designId)) throw new LiveReadError("Некорректная ссылка на связанный документ.");
  return projectOf("bcc", bcc);
}

// CMD/QRY sourceFields are free annotations, not a contractual BCC reference.
function unlinkedApi(kind) {
  return new LiveReadError(`Связь с контекстом не подтверждена. Откройте ${kind === "cmd" ? "Command" : "Query"} API отдельно из реестра по идентификатору и версии.`);
}

/** A different owner is a negative result. Missing evidence is not a negative result. */
export function matchesContext(kind, detail, bcc) {
  const project = contextProject(kind, bcc);
  if (projectOf(kind, detail) !== project) return false;
  if (contract(kind).versioned) throw unlinkedApi(kind);
  const producer = detail.sourceFields.producerServiceDesignId;
  if (!isId(producer)) {
    throw new LiveReadError(`${kindLabel(kind)}: связь с контекстом не определена. Реестр не вернул корректный sourceFields.producerServiceDesignId.`);
  }
  return producer === bcc.designId;
}

// Bound one operation, including asynchronous login and body parsing. Check the
// supplied signal after login so a late token cannot revive a cancelled operation.
export async function withDeadline(signal, operation) {
  signal?.throwIfAborted();
  const controller = new globalThis.AbortController();
  const cancel = () => controller.abort(signal.reason);
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(new LiveReadError("Истекло время ожидания рабочего API.")), REQUEST_TIMEOUT_MS);
  let rejectOnAbort;
  const cancelled = new Promise((_, reject) => {
    rejectOnAbort = () => reject(controller.signal.reason);
    controller.signal.addEventListener("abort", rejectOnAbort, { once: true });
  });
  try {
    return await Promise.race([operation(controller.signal), cancelled]);
  } finally {
    clearTimeout(timer);
    controller.signal.removeEventListener("abort", rejectOnAbort);
    signal?.removeEventListener("abort", cancel);
  }
}

/** The normal entry always requires HTTPS and an in-memory user token. */
export function liveTransport({ apiOrigin, getAccessToken, request = globalThis.fetch } = {}) {
  return {
    origin: httpsOrigin(apiOrigin), request,
    async authorize() {
      const token = await getAccessToken?.();
      return hasText(token) && !/\s/.test(token) ? { Authorization: `Bearer ${token}` } : null;
    },
  };
}

export function createLiveDmaReader(options) {
  return readerForTransport(liveTransport(options));
}

export function readerForTransport({ origin, authorize, request }) {
  function get(path, signal) {
    if (!origin) throw new LiveReadError("Рабочий HTTPS-адрес DMA не настроен.");
    return withDeadline(signal, async (active) => {
      let auth;
      try { auth = await authorize(); }
      catch { throw new LiveReadError("Не удалось подтвердить вход в DMA.", 401); }
      active.throwIfAborted();
      if (!auth) throw new LiveReadError("Для чтения нужен штатный вход владельца.", 401);
      let response;
      try {
        response = await request(`${origin}${path}`, {
          method: "GET", headers: { Accept: "application/json", ...auth },
          credentials: "omit", redirect: "error", cache: "no-store", signal: active,
        });
      } catch {
        throw new LiveReadError("Не удалось связаться с рабочим API.");
      }
      active.throwIfAborted();
      if (response.status !== 200) {
        const message = { 401: "Требуется вход.", 403: "Нет доступа к документам.", 404: "Запрошенный ресурс не найден (HTTP 404)." }[response.status];
        throw new LiveReadError(message ?? `Рабочий API вернул HTTP ${response.status}.`, response.status);
      }
      try { return await response.json(); }
      catch { throw new LiveReadError("Рабочий API вернул некорректный JSON."); }
    });
  }

  async function list(kind, { q = "", signal } = {}) {
    const { path, versioned } = contract(kind);
    const items = [];
    const ids = new Set();
    const versions = new Set();
    let total, pageSize;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const params = new URLSearchParams({ page, pageSize: PAGE_SIZE, ...(q ? { q } : {}) });
      const result = await get(`${path}?${params}`, signal);
      signal?.throwIfAborted();
      if (!Array.isArray(result?.items) || !Number.isSafeInteger(result.total) || result.total < 0 ||
          result.page !== page || (page > 1 && (result.total !== total || result.pageSize !== pageSize)) ||
          (result.pageSize !== undefined && (!Number.isInteger(result.pageSize) || result.pageSize < 1 || result.pageSize > 100)) ||
          result.items.length > (result.pageSize ?? PAGE_SIZE)) {
        throw new LiveReadError(`${kindLabel(kind)}: неполный или некорректный список. Повторите чтение.`);
      }
      total = result.total;
      pageSize = result.pageSize;
      for (const item of result.items) {
        const id = documentId(kind, item);
        checkRef(kind, { id, designId: item.designId, apiVersion: item.apiVersion });
        if (kind === "bcc" && (!hasText(item.name) || item.id !== id)) throw new LiveReadError("Некорректная карточка контекста.");
        if (ids.has(id)) throw new LiveReadError(`${kindLabel(kind)}: повторная карточка документа. Повторите чтение.`);
        ids.add(id);
        if (versioned) {
          const key = `${item.designId}:${item.apiVersion}`;
          if (versions.has(key)) throw new LiveReadError(`${kindLabel(kind)}: неоднозначная пара designId и apiVersion.`);
          versions.add(key);
        }
        items.push(item);
      }
      if (items.length === total) return items;
      if (!result.items.length || items.length > total) break;
    }
    throw new LiveReadError(`${kindLabel(kind)}: не удалось прочитать все страницы реестра. Повторите чтение.`);
  }

  async function exact(kind, ref, { signal } = {}) {
    checkRef(kind, ref);
    const { path, versioned } = contract(kind);
    const detail = await get(`${path}/${ref.id}`, signal);
    signal?.throwIfAborted();
    if (documentId(kind, detail) !== ref.id || detail.designId !== ref.designId || (kind === "bcc" && !hasText(detail.name))) {
      throw new LiveReadError(`${kindLabel(kind)}: API вернул другой документ или неверный designId.`);
    }
    if (versioned && detail.apiVersion !== ref.apiVersion) throw new LiveReadError(`${kindLabel(kind)}: API вернул другую apiVersion.`);
    if (detail.sourceFields?.project !== undefined && detail.project !== undefined && detail.project !== detail.sourceFields.project) {
      throw new LiveReadError(`${kindLabel(kind)}: проект документа противоречит sourceFields.project.`);
    }
    const detailProject = detail.project !== undefined ? detail.project : detail.sourceFields?.project;
    if (ref.project !== undefined && ref.project !== (detailProject ?? null)) {
      throw new LiveReadError(`${kindLabel(kind)}: проект документа не совпадает с карточкой реестра.`);
    }
    return detail;
  }

  async function related(kind, bcc, { signal, onIncomplete } = {}) {
    const project = contextProject(kind, bcc);
    // The HTTP lists have no project or producer filter. Count all rows before
    // excluding other projects. Neither names nor shared design IDs imply ownership.
    const items = await list(kind, { signal });
    signal?.throwIfAborted();
    const candidates = items.filter((item) => !hasText(item.project) || item.project === project);
    if (!candidates.length) return [];
    if (contract(kind).versioned) throw unlinkedApi(kind);
    const matches = [];
    let missingEvidence;
    const group = new globalThis.AbortController();
    const cancel = () => group.abort(signal.reason);
    signal?.addEventListener("abort", cancel, { once: true });
    let next = 0;
    async function worker() {
      while (next < candidates.length) {
        group.signal.throwIfAborted();
        const index = next++;
        const item = candidates[index];
        const detail = await exact(kind, {
          id: documentId(kind, item), designId: item.designId, apiVersion: item.apiVersion, project: item.project,
        }, { signal: group.signal });
        // A legacy row without a known owner must neither hide valid matches nor
        // turn an inconclusive search into a definite absence. Transport failures
        // and contradictions between list/detail still invalidate the whole read.
        try {
          if (matchesContext(kind, detail, bcc)) matches[index] = detail;
        } catch (error) {
          if (!(error instanceof LiveReadError)) throw error;
          missingEvidence = error;
        }
      }
    }
    try {
      await Promise.all(Array.from({ length: Math.min(DETAIL_WORKERS, candidates.length) }, worker));
      signal?.throwIfAborted();
      const verified = matches.filter(Boolean);
      if (missingEvidence) {
        if (!verified.length) throw missingEvidence;
        onIncomplete?.();
      }
      return verified;
    } catch (error) {
      group.abort(error);
      throw error;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  async function openapi(kind, id, { signal } = {}) {
    if (!["cmd", "qry", "mv"].includes(kind) || !isId(id)) throw new LiveReadError("Некорректная ссылка на OpenAPI.");
    const spec = await get(`${contract(kind).path}/${id}/openapi`, signal);
    signal?.throwIfAborted();
    if (!hasText(spec?.openapi) || (kind === "mv" && spec["x-materialized-view-id"] !== undefined && spec["x-materialized-view-id"] !== id)) {
      throw new LiveReadError("API вернул неверный документ OpenAPI.");
    }
    return spec;
  }

  return {
    listBcc: (options) => list("bcc", options),
    getBcc: (ref, options) => exact("bcc", ref, options),
    async listApis(kind, { signal } = {}) {
      if (!contract(kind).versioned) throw new LiveReadError("Нужен вид документа Command API или Query API.");
      return list(kind, { signal });
    },
    exact, related, openapi,
  };
}
