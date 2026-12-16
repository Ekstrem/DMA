const ROOT = "/api/v1/bounded-contexts";
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 50;

export class LiveReadError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

/** URL comes from delivery; an owner access token comes from the future in-memory OIDC adapter. */
export function createLiveDmaReader({ apiOrigin, getAccessToken, request = globalThis.fetch } = {}) {
  let origin;
  try {
    const url = new URL(apiOrigin);
    if (url.protocol === "https:" && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash) origin = url.origin;
  } catch {
    // Missing or malformed deployment settings never select another data source.
  }

  async function get(path, signal) {
    if (!origin) throw new LiveReadError("Рабочий HTTPS-адрес DMA не настроен.");
    const token = await getAccessToken?.();
    if (signal?.aborted) throw signal.reason;
    if (!token) throw new LiveReadError("Для чтения нужен штатный вход владельца.", 401);
    let response;
    try {
      response = await request(`${origin}${path}`, {
        method: "GET", headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
        credentials: "omit", redirect: "error", cache: "no-store", signal,
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new LiveReadError("Не удалось связаться с рабочим API.");
    }
    if (response.status !== 200) {
      const message = { 401: "Требуется вход.", 403: "Нет доступа к документам.", 404: "Документ не найден." }[response.status];
      throw new LiveReadError(message ?? `Рабочий API вернул HTTP ${response.status}.`, response.status);
    }
    try { return await response.json(); }
    catch { throw new LiveReadError("Рабочий API вернул некорректный JSON."); }
  }

  const validBcc = (item) => item && ID.test(item.id) && ID.test(item.designId) &&
    typeof item.name === "string" && item.name.length > 0;

  return {
    async listBcc({ q = "", signal } = {}) {
      const items = [];
      const ids = new Set();
      let total;
      for (let page = 1; page <= 200; page += 1) {
        const params = new URLSearchParams({ page, pageSize: PAGE_SIZE, ...(q ? { q } : {}) });
        const result = await get(`${ROOT}?${params}`, signal);
        if (!Array.isArray(result?.items) || !Number.isSafeInteger(result.total) || result.total < 0 ||
            result.page !== page || (total !== undefined && result.total !== total)) {
          throw new LiveReadError("Неполный или некорректный список контекстов. Повторите чтение.");
        }
        total = result.total;
        for (const item of result.items) {
          if (!validBcc(item) || ids.has(item.id)) throw new LiveReadError("Некорректная или повторная карточка контекста.");
          ids.add(item.id);
          items.push(item);
        }
        if (items.length === total) return items;
        if (!result.items.length || items.length > total) break;
      }
      throw new LiveReadError("Не удалось прочитать все страницы реестра. Повторите чтение.");
    },

    async getBcc(ref, { signal } = {}) {
      if (!ID.test(ref?.id) || !ID.test(ref?.designId)) throw new LiveReadError("Некорректная ссылка на контекст.");
      const detail = await get(`${ROOT}/${ref.id}`, signal);
      if (!validBcc(detail) || detail.id !== ref.id || detail.designId !== ref.designId) {
        throw new LiveReadError("API вернул другой документ контекста.");
      }
      return detail;
    },
  };
}
