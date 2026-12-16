import { documentId, LiveReadError } from "./live-dma-reader.js";

const MAX_BYTES = 128 * 1024;
const UTF8 = new globalThis.TextEncoder();
const LABEL = { bcc: "Контекст (BCC)", adc: "Агрегат", cmd: "Команды (CMD)", qry: "Запросы (QRY)", mv: "Представление (MV)" };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const HASH = /^[0-9a-f]{64}$/;
const EDITION = /^[0-9]+\.[0-9]+$/;
const API_VERSION = /^(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}$/;
const matches = (value, pattern) => typeof value === "string" && pattern.test(value);
const versioned = (kind) => kind === "cmd" || kind === "qry";

function hasFields(value, fields) {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((key) => Object.hasOwn(value, key));
}

// JSON.parse already checked the grammar, but silently overwrites duplicate keys
// and can round a decimal to an integer. Inspect only those tokens in the source.
function checkTokens(text) {
  const scopes = [];
  const tokens = /("(?:[^"\\]|\\.)*")(\s*:)?|[{}]|-?\d[\d.eE+-]*/g;
  for (const [token, string, colon] of text.matchAll(tokens)) {
    if (token === "{") scopes.push(new Set());
    else if (token === "}") scopes.pop();
    else if (colon) {
      const keys = scopes.at(-1);
      const key = JSON.parse(string);
      if (keys.has(key)) throw new LiveReadError("В комплекте повторяется поле JSON.");
      keys.add(key);
    } else if (!string && !/^\d+$/.test(token)) {
      throw new LiveReadError("В комплекте допустимы только неотрицательные целые числа.");
    }
  }
}

function checkItems({ items, service }, selectedDesignId) {
  if (!Array.isArray(items) || items.length > 100) throw new LiveReadError("Нужен список не более чем из 100 документов.");
  const counts = { bcc: 0, adc: 0, cmd: 0, qry: 0, mv: 0 };
  const seen = new Set();
  for (const item of items) {
    const ref = item?.ref;
    const kind = ref?.kind;
    if (typeof kind !== "string" || !Object.hasOwn(LABEL, kind)) throw new LiveReadError("Неизвестный вид документа в комплекте.");
    const fields = ["kind", "documentId", "designId"];
    if (versioned(kind)) fields.push("apiVersion");
    if (!hasFields(item, ["ref", "modelEdition", "revision", "contentHash", "sourceFieldsHash"]) ||
        !hasFields(ref, fields) || !matches(ref.documentId, UUID) || !matches(ref.designId, UUID) ||
        (versioned(kind) && !matches(ref.apiVersion, API_VERSION)) || !matches(item.modelEdition, EDITION) ||
        !Number.isSafeInteger(item.revision) || item.revision < 0 ||
        !matches(item.contentHash, HASH) || !matches(item.sourceFieldsHash, HASH)) {
      throw new LiveReadError(`${LABEL[kind]}: неверная ссылка или редакция документа в комплекте.`);
    }
    const key = `${kind}:${ref.documentId}`;
    if (seen.has(key)) throw new LiveReadError(`${LABEL[kind]}: документ указан дважды.`);
    seen.add(key);
    counts[kind] += 1;
    if (kind === "bcc" && (service !== ref.documentId || (selectedDesignId != null && selectedDesignId !== ref.designId))) {
      throw new LiveReadError(`${LABEL.bcc}: комплект не соответствует сервису или выбранному контексту.`);
    }
  }
  for (const [kind, count] of Object.entries(counts)) {
    if (!count) throw new LiveReadError(`${LABEL[kind]}: документ отсутствует в комплекте.`);
    if (kind !== "adc" && count > 1) throw new LiveReadError(`${LABEL[kind]}: нужен ровно один документ.`);
  }
}

function parsePin(text, environment, selectedDesignId) {
  if (environment !== "dtf-test") throw new LiveReadError("Закреплённые комплекты доступны только в тестовой среде.");
  if (typeof text !== "string" || text.length > MAX_BYTES || UTF8.encode(text).length > MAX_BYTES) {
    throw new LiveReadError("Нужен JSON размером до 128 КиБ.");
  }
  let input;
  try { input = JSON.parse(text); }
  catch { throw new LiveReadError("Не удалось разобрать JSON комплекта."); }
  if (!hasFields(input, ["releaseId", "release"]) || !matches(input.releaseId, HASH) ||
      !hasFields(input.release, ["format", "environment", "project", "service", "items"]) ||
      input.release.format !== 1 || typeof input.release.project !== "string" || !input.release.project.trim()) {
    throw new LiveReadError("Неверный формат закреплённого комплекта.");
  }
  if (input.release.environment !== environment) throw new LiveReadError("Комплект предназначен для другой среды.");
  checkItems(input.release, selectedDesignId);
  checkTokens(text);
  return input;
}

function sortKeys(_key, value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
}

async function fingerprint(release) {
  const bytes = UTF8.encode(JSON.stringify(release, sortKeys));
  try {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    throw new LiveReadError("Не удалось проверить целостность комплекта.");
  }
}

function readError(kind, error) {
  const code = error?.status;
  const status = Number.isInteger(code) && code >= 100 && code <= 599 ? code : 0;
  const reason = { 401: "требуется вход", 403: "нет доступа", 404: "документ не найден" }[status] ?? "не удалось прочитать закреплённый документ";
  return new LiveReadError(`${LABEL[kind]}: ${reason}${status ? ` (HTTP ${status})` : ""}.`, status);
}

/** Only an explicit dtf_pin set establishes membership. Never expose a partial set. */
export async function readRelease(reader, text, { environment, signal, selectedDesignId } = {}) {
  signal?.throwIfAborted();
  const { releaseId, release } = parsePin(text, environment, selectedDesignId);
  const hash = await fingerprint(release);
  signal?.throwIfAborted();
  if (hash !== releaseId) throw new LiveReadError("Не совпадает контрольная сумма комплекта.");

  const docs = { bcc: [], adc: [], cmd: [], qry: [], mv: [] };
  for (const item of release.items) {
    const { kind, documentId: id, ...fields } = item.ref;
    let detail, actualId;
    try {
      detail = await reader.exact(kind, { id, ...fields, project: release.project }, { signal });
      actualId = documentId(kind, detail);
    } catch (error) {
      signal?.throwIfAborted();
      throw readError(kind, error);
    }
    signal?.throwIfAborted();
    if (actualId !== id || detail.designId !== fields.designId || (versioned(kind) && detail.apiVersion !== fields.apiVersion) ||
        detail.status !== "Published" || detail.modelEdition !== item.modelEdition || detail.revision !== item.revision ||
        detail.contentHash !== item.contentHash || detail.sourceFieldsHash !== item.sourceFieldsHash ||
        detail.sourceFields?.project !== release.project || (Object.hasOwn(detail, "project") && detail.project !== release.project)) {
      throw new LiveReadError(`${LABEL[kind]}: документ не опубликован или не соответствует закреплённой редакции.`);
    }
    docs[kind].push(detail);
  }
  return { releaseId, docs };
}
