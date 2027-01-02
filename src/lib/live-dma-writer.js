import { collection, documentId, liveTransport, matchesContext, withDeadline } from "./live-dma-reader.js";
import { draftFields, equal, matchesDraft, sameModel, WriteError } from "./live-dma-payload.js";
import { isSemVer } from "./cmd-api.js";

const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const transitions = {
  start: { to: "Draft" }, save: { from: ["Draft"], to: "Draft" }, publish: { from: ["Draft"], to: "Published" },
  revise: { from: ["Published"], to: "Draft" }, deprecate: { from: ["Draft", "Published"], to: "Deprecated" },
};
const api = (kind) => kind === "cmd" || kind === "qry";
const child = (kind) => kind === "adc" || kind === "mv";
const validId = (id) => typeof id === "string" && ID.test(id) && /[1-9a-f]/.test(id);
const hasText = (value) => typeof value === "string" && value.trim() !== "";
const hash = (value) => typeof value === "string" && HASH.test(value);
const validRevision = (value) => Number.isSafeInteger(value) && value > 0;
const stale = () => new WriteError("Редакция или идентификатор изменились. Обновите данные перед записью.", 409);

function rejection(status) {
  const messages = {
    400: "Сервис отклонил команду. Проверьте поля и статус документа.",
    401: "Требуется штатный вход в DMA.", 403: "Нет права на запись.", 404: "Документ не найден.",
    409: "Конфликт идентификатора или редакции. Обновите данные.",
    422: "Сервис отклонил данные документа.", 429: "Превышен лимит обращений к сервису.",
  };
  return new WriteError(messages[status] ?? "Не удалось проверить документ перед записью.", status);
}

function unknown() {
  const error = new WriteError("Исход команды неизвестен. Не повторяйте запись. Обновите данные и проверьте документ.");
  error.unknownOutcome = true;
  return error;
}

function refOf(kind, doc) {
  const id = documentId(kind, doc);
  if (!validId(id) || !validId(doc.designId)) throw stale();
  return { id, designId: doc.designId, ...(api(kind) ? { apiVersion: doc.apiVersion } : {}) };
}

function checkInput(kind, action, state, original, bcc, reason) {
  if (typeof action !== "string" || !Object.hasOwn(transitions, action) || !state) throw new WriteError("Неизвестная команда или нет формы.");
  if (action === "start") {
    if (original || state._apiId || state._apiStatus || state._apiRevision != null || !validId(state._designId)) {
      throw new WriteError("Для создания нужен новый designId без существующего документа.");
    }
  } else {
    if (!original || !transitions[action].from.includes(original.status)) throw new WriteError("Команда недоступна в текущем статусе.");
    if (state._apiId !== documentId(kind, original) || state._designId !== original.designId ||
        !validRevision(original.revision) || typeof original.modelEdition !== "string" || !/^\d+\.\d+$/.test(original.modelEdition) ||
        (state._saved && !equal(state._saved, original)) ||
        (state._apiRevision != null && state._apiRevision !== original.revision) ||
        (state._modelEdition != null && state._modelEdition !== original.modelEdition) ||
        (state._apiStatus != null && state._apiStatus !== original.status)) throw stale();
    // null is legal on an unannotated legacy document, but sending null on Save
    // would disable the service's annotation CAS. Lifecycle DTOs do not replace it.
    if (!hash(original.sourceFieldsHash) && (action === "save" || original.sourceFieldsHash !== null || Object.keys(original.sourceFields ?? {}).length)) {
      throw new WriteError("Нет достоверного sourceFieldsHash для проверки аннотаций.");
    }
    if (action === "deprecate" && !hasText(reason)) throw new WriteError("Укажите причину вывода документа из обращения.");
  }
  if (kind === "adc") {
    const key = state._aggregateKey ?? state.aggregateKey;
    if (!hasText(key) || (original && key !== original.aggregateKey)) throw new WriteError("Проверьте ключ агрегата.");
  }
  if (api(kind)) {
    if (bcc != null) throw new WriteError("Контракт связи API с контекстом не подтверждён. Откройте API в отдельном реестре.");
    if ([state, original].some((doc) => doc && ("routeProfile" in doc || "schemaCatalog" in doc))) {
      throw new WriteError("Этот формат API не поддерживается текущим контрактом записи.");
    }
    if (typeof state.version !== "string" || !isSemVer(state.version) ||
        (original && (state.version !== original.apiVersion || state._apiVersionKey !== original.apiVersion))) {
      throw new WriteError("Нужна точная неизменённая версия API (apiVersion).");
    }
    if (original && state.project != null && state.project !== (original.sourceFields?.project ?? "")) throw stale();
  }
  if (child(kind) && !bcc) throw new WriteError("Не выбран родительский контекст.");
}

function makeBody(kind, action, state, original, bcc, reason) {
  if (action === "start") return {
    designId: state._designId,
    ...(kind === "adc" ? { aggregateKey: (state._aggregateKey ?? state.aggregateKey).trim() } : {}),
    ...draftFields(kind, state, null, bcc),
  };
  const cas = { expectedRevision: original.revision };
  if (action === "save") return {
    ...cas, expectedSourceFieldsHash: original.sourceFieldsHash, ...draftFields(kind, state, original, bcc),
  };
  return action === "deprecate" ? { ...cas, reason: reason.trim() } : cas;
}

// Model edition changes only on a canonical Save. An annotation-only Save or
// no-op keeps the revision, as do all three lifecycle commands (ADR-005).
function verifyReceipt(kind, action, receipt, body, original) {
  const id = kind === "bcc" ? receipt.aggregateId : documentId(kind, receipt);
  if (!validId(id) || (original && id !== documentId(kind, original)) || receipt.designId !== (original ?? body).designId ||
      (api(kind) && receipt.apiVersion !== (original ?? body).apiVersion) ||
      (kind === "adc" && receipt.aggregateKey !== (original ?? body).aggregateKey) ||
      receipt.status !== transitions[action].to || !validRevision(receipt.revision) ||
      (body.sourceFields && !hash(receipt.sourceFieldsHash)) ||
      receipt.isSuccess !== true || !["Success", "WithWarnings"].includes(receipt.result)) throw unknown();
  let revision = original?.revision ?? 1;
  let edition = original?.modelEdition ?? "1.0";
  if (action === "save" && receipt.revision === revision + 1) {
    revision++;
    const [major, minor] = edition.split(".");
    edition = `${major}.${BigInt(minor) + 1n}`;
  }
  if (receipt.revision !== revision || receipt.modelEdition !== edition ||
      (!body.sourceFields && original?.sourceFieldsHash !== receipt.sourceFieldsHash)) throw unknown();
  return { id, designId: receipt.designId, ...(api(kind) ? { apiVersion: receipt.apiVersion } : {}) };
}

// Compare editable content across lifecycle operations, not the history or
// publication metadata. For Save, the annotation hash follows the document map
// (and, only in MV, the ordered vector of per-view source strings).
function matchesResult(kind, body, original, detail) {
  if (detail.sourceFields?.project !== undefined && detail.project !== undefined && detail.project !== detail.sourceFields.project) return false;
  if (!body.sourceFields) {
    const metadata = ["status", "updatedAt", "publication", "verification", "contentHash", "reason", "deprecationReason"];
    return Object.keys(original).every((key) => metadata.includes(key) || equal(original[key], detail[key]));
  }
  if (!matchesDraft(kind, body, detail)) return false;
  if (!original) return true;
  const viewSources = (doc) => doc.views.map((v) => v.sourceFields ?? null);
  const sameAnnotations = equal(original.sourceFields, detail.sourceFields) &&
    (kind !== "mv" || equal(viewSources(original), viewSources(detail)));
  return sameAnnotations === (original.sourceFieldsHash === detail.sourceFieldsHash) &&
    sameModel(body, original, detail) === (original.revision === detail.revision);
}

async function preflight(reader, kind, action, state, original, bcc, reason, signal) {
  checkInput(kind, action, state, original, bcc, reason);
  const body = makeBody(kind, action, state, original, bcc, reason);
  let parent;
  if (child(kind)) {
    const ref = refOf("bcc", bcc);
    parent = await reader.exact("bcc", ref, { signal });
    if (!equal(refOf("bcc", parent), ref) || (action === "start" && parent.status === "Deprecated") ||
      (bcc.sourceFields?.project ?? bcc.project) !== parent.sourceFields?.project ||
      ["project", "status", "revision", "modelEdition", "sourceFieldsHash"].some((key) => bcc[key] !== undefined && parent[key] !== bcc[key]) ||
      !matchesContext(kind, original ?? body, parent)) {
      throw new WriteError("Не подтверждена связь с выбранным контекстом. Обновите данные.");
    }
  }
  let path = collection(kind);
  if (original) {
    const ref = refOf(kind, original);
    const fresh = await reader.exact(kind, ref, { signal });
    // Covers annotation-only writes, status changes and BCC subdomain (outside both hashes).
    if (!equal(original, fresh)) throw stale();
    path += `/${ref.id}/${action === "save" ? "draft" : action}`;
  }
  return { body, path, parent };
}

export function createLiveDmaWriter(options = {}) {
  return writerForTransport(liveTransport(options), options.reader, options.canWrite);
}

export function writerForTransport({ origin, authorize, request }, reader, canWrite) {
  const uncertain = new WeakSet();
  let busy = false;

  async function execute({ kind, action, state, original = null, bcc, reason, signal } = {}) {
    if (canWrite !== true) throw rejection(403);
    if (!origin) throw new WriteError("Рабочий HTTPS-адрес DMA не настроен.");
    if (typeof reader?.exact !== "function" || typeof request !== "function") throw new WriteError("Рабочий клиент DMA не настроен.");
    if (busy) throw new WriteError("Дождитесь завершения предыдущей команды.");
    const identity = original ?? state;
    if (uncertain.has(identity)) throw unknown();
    busy = true;
    let sent = false;
    try {
      collection(kind);
      signal?.throwIfAborted();
      const auth = await withDeadline(signal, async () => {
        try { return await authorize(); } catch { throw rejection(401); }
      });
      signal?.throwIfAborted();
      if (!auth) throw rejection(401);
      const { body, path, parent } = await preflight(reader, kind, action, state, original, bcc, reason, signal);
      const json = JSON.stringify(body);
      const receipt = await withDeadline(signal, async (active) => {
        active.throwIfAborted();
        sent = true;
        const response = await request(origin + path, {
          method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json", ...auth },
          body: json, credentials: "omit", redirect: "error", cache: "no-store", signal: active,
        });
        if ([400, 401, 403, 404, 409, 422, 429].includes(response.status)) {
          sent = false;
          throw rejection(response.status);
        }
        if (response.status !== 200) throw unknown();
        return response.json();
      });
      const ref = verifyReceipt(kind, action, receipt, body, original);
      const detail = await reader.exact(kind, ref, { signal });
      signal?.throwIfAborted();
      if (!equal(refOf(kind, detail), ref) || ["status", "modelEdition", "revision", "sourceFieldsHash"]
        .some((key) => receipt[key] !== detail[key]) || (kind === "adc" && detail.aggregateKey !== receipt.aggregateKey) ||
        (parent && !matchesContext(kind, detail, parent)) || !matchesResult(kind, body, original, detail)) {
        throw unknown();
      }
      return detail;
    } catch (error) {
      if (sent) {
        uncertain.add(identity);
        throw unknown();
      }
      if (error instanceof WriteError) throw error;
      if (signal?.aborted) throw new WriteError("Команда отменена до отправки.");
      throw rejection(Number.isInteger(error?.status) ? error.status : 0);
    } finally {
      busy = false;
    }
  }
  return { execute };
}
