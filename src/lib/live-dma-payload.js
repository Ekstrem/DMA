import { bcStateToDocument } from "./commands-api.js";
import { aggStateToDocument } from "./agg-api.js";
import { CANONICAL_RESPONSE_DTO, cmdStateToDocument } from "./cmd-api.js";
import { queryStateToDocument } from "./query-api.js";
import { mvStateToDocument } from "./mv-api.js";
import { canonicalJson } from "./command-engine.js";
import { formFromDetail } from "./live-form-state.js";

// Only the DTO fields exposed by the services' Start/Save contracts are writable.
// In particular, a detail is NOT a draft: no publication, verification or EDM metadata.
const projectors = {
  bcc: bcStateToDocument, adc: aggStateToDocument, cmd: cmdStateToDocument,
  qry: queryStateToDocument, mv: mvStateToDocument,
};
const fieldTypes = {
  String: "string", Int32: "int", Int64: "int64", Number: "number", Boolean: "boolean",
  Uuid: "Guid", DateTime: "DateTimeOffset", Array: "array", Object: "object",
};
export const equal = (a, b) => a === b || canonicalJson(a) === canonicalJson(b);
const present = (value) => typeof value === "string" && value.trim() !== "";
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const keys = (a, b) => new Set([...Object.keys(a), ...Object.keys(b)]);

export class WriteError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

function unsafeEdit() {
  throw new WriteError("Форма не может сохранить эту правку без потери структурированных данных. Проверьте исходный документ.");
}

function project(kind, state, original) {
  const doc = projectors[kind](state);
  if (kind === "bcc") {
    // The current service accepts subdomain at the root, not as a new annotation.
    doc.sourceFields = present(state.project) ? { project: state.project.trim() } : {};
    if (present(state.subdomain)) doc.subdomain = state.subdomain;
    for (const field of ["classification", "role"]) if (!doc[field]) delete doc[field];
    for (const row of doc.relationships) if (!row.pattern) row.pattern = null;
  }
  if (kind === "adc" && present(state.noEventsReason)) doc.noEventsReason = state.noEventsReason;
  if (kind === "cmd") {
    // Free text and a confirmed OperationResponse are independent contract fields.
    doc.responseDto = original ? original.responseDto : state.responseDtoCanonical ?? CANONICAL_RESPONSE_DTO;
    if (present(state.responseDto)) doc.sourceResponseDto = state.responseDto;
    delete doc.sourceFields; // never take the replacement map from form._preserved
  }
  if (kind === "qry") {
    for (const key of ["uriName", "noEndpointsReason"]) if (present(state[key])) doc[key] = state[key];
    for (const dto of doc.responseDtos) {
      for (const field of dto.fields) {
        if (Object.hasOwn(fieldTypes, field.type)) field.type = fieldTypes[field.type];
      }
    }
  }
  if (kind === "mv") {
    if (doc.views.length !== state.views.length) throw new WriteError("Укажите имя каждой таблицы.");
    // viewKey assigned by the service is immutable; only NEW rows can omit it.
    for (const saved of original?.views ?? []) {
      const index = state.views.findIndex((v) => v._viewKey === saved.viewKey);
      if (!saved.viewKey || index < 0 || doc.views[index].tableName !== saved.tableName) unsafeEdit();
      doc.views[index].viewKey = saved.viewKey;
    }
  }
  return doc;
}

// The legacy editors render some structures as synthetic text. Apply only the
// difference between the two projections to raw data. Never match hidden data by
// array position after an edit, or overwrite a confirmed structure with free text.
function mergeRows(raw, before, after, key) {
  if (raw.length !== before.length) unsafeEdit();
  const identity = { views: "viewKey", consumers: "consumer", invariants: "text", policies: "sourceText" }[key] ?? "name";
  const index = new Map();
  for (const [i, row] of before.entries()) {
    const id = row[identity];
    if (!present(id) || index.has(id)) unsafeEdit();
    index.set(id, i);
  }
  const result = after.map((row) => {
    const id = row[identity];
    if (!index.has(id)) return row;
    const i = index.get(id);
    index.delete(id);
    return mergeEdit(raw[i], before[i], row, key);
  });
  // Removing or renaming an incompletely represented row is ambiguous.
  for (const i of index.values()) if (!equal(raw[i], before[i])) unsafeEdit();
  return result;
}

function mergeEdit(raw, before, after, key) {
  if (equal(before, after)) return raw;
  if (equal(raw, before) || (raw == null && before == null)) return after;
  if ([raw, before, after].every(Array.isArray)) return mergeRows(raw, before, after, key);
  if ([raw, before, after].every(record)) {
    if (key === "valueObjects" && raw.attributes?.length && before.sourceProps !== after.sourceProps) unsafeEdit();
    if (key === "requestDtos" && raw.fields?.length && before.sourceFields !== after.sourceFields) unsafeEdit();
    const result = { ...raw };
    for (const field of keys(before, after)) {
      if (equal(before[field], after[field])) continue;
      const value = mergeEdit(raw[field], before[field], after[field], field);
      if (value === undefined) delete result[field];
      else result[field] = value;
    }
    return result;
  }
  // The actual value is not the text/list the editor showed. No lossy conversion.
  return unsafeEdit();
}

export function draftFields(kind, state, original, bcc) {
  const initial = original && formFromDetail(kind, original);
  const current = { ...initial, ...state };
  const next = project(kind, current, original);
  const annotations = original ? original.sourceFields : state._sourceFields;
  if (annotations != null && !record(annotations)) unsafeEdit();
  if (!present(next.name ?? next.contextName)) throw new WriteError("Укажите имя документа или контекста.");
  if (kind === "adc" && !present(next.createdWhen)) throw new WriteError("Укажите условие создания агрегата.");
  if (kind === "mv" && !next.views.length) throw new WriteError("Добавьте таблицу представления.");

  if (!original) {
    next.sourceFields = { ...annotations, ...next.sourceFields };
    if (kind === "bcc" || kind === "cmd" || kind === "qry") {
      if (!present(state.project)) throw new WriteError("Выберите проект нового документа.");
      if (kind !== "bcc" && Object.hasOwn(next.sourceFields, "producerServiceDesignId")) unsafeEdit();
      next.sourceFields.project = state.project.trim();
    } else {
      // Only ADC and MV have an approved authoring link in dma-live.md.
      const project = bcc.sourceFields?.project ?? bcc.project;
      if (!present(project)) throw new WriteError("У родительского контекста не указан проект.");
      const link = { project, producerServiceDesignId: bcc.designId };
      for (const [key, value] of Object.entries(link)) {
        if (Object.hasOwn(next.sourceFields, key) && next.sourceFields[key] !== value) unsafeEdit();
      }
      Object.assign(next.sourceFields, link);
    }
    return next;
  }

  const before = project(kind, initial, original);
  const doc = {};
  for (const key of keys(before, next)) {
    if (key === "sourceFields") continue;
    // Unchanged top-level values, including optional/null fields, retain the wire representation.
    if (equal(before[key], next[key])) doc[key] = original[key];
    else if (Array.isArray(before[key])) doc[key] = mergeEdit(original[key] ?? [], before[key], next[key], key);
    else doc[key] = next[key];
  }
  const extra = {
    bcc: ["subdomain"], adc: ["states", "noEventsReason"], cmd: ["uriName", "noEndpointsReason", "sourceResponseDto"],
    qry: ["uriName", "noEndpointsReason"], mv: [],
  };
  for (const key of extra[kind]) {
    if (!Object.hasOwn(doc, key) && original[key] != null) doc[key] = original[key];
  }
  doc.sourceFields = mergeEdit(annotations ?? {}, before.sourceFields ?? {}, next.sourceFields ?? {}, "sourceFields");
  return doc;
}

// A receipt alone is not proof of persistence: in particular, BCC subdomain is
// outside both hashes. Compare the submitted fields, allowing only service-side
// normalization and defaults. Neither annotation maps nor example items are lossy.
function matchesValue(kind, key, sent, actual) {
  if (sent == null) return actual == null;
  if (key === "sourceFields" || key === "items") return equal(sent, actual);
  if (Array.isArray(sent)) {
    if (!Array.isArray(actual) || sent.length !== actual.length) return false;
    if (kind === "cmd") {
      // CommandApiDocument.sort_collections sorts all four public lists.
      const sorted = (rows) => rows.map(canonicalJson).sort();
      return equal(sorted(sent), sorted(actual));
    }
    return sent.every((row, i) => matchesValue(kind, key, row, actual[i]));
  }
  if (record(sent)) {
    if (!record(actual) || (key === "views" && !present(actual.viewKey))) return false;
    return Object.entries(sent).every(([field, value]) => matchesValue(kind, field, value, actual[field]));
  }
  if (typeof sent === "string") {
    if (kind === "bcc" && key !== "subdomain") return sent.replace(/\r\n?/g, "\n").normalize() === actual;
    if (kind === "mv" && ["contextName", "tableName", "queryApi", "readModelClass", "indexes", "event", "column", "dbType", "source", "queryDto"].includes(key)) {
      return sent.trim() === actual;
    }
  }
  return sent === actual;
}

export function matchesDraft(kind, body, detail) {
  return Object.entries(body).every(([field, value]) =>
    field === "expectedRevision" || field === "expectedSourceFieldsHash" || matchesValue(kind, field, value, detail[field]));
}

// Compare the saved canonical fields, not display text or lifecycle metadata.
// A free-text source on an API DTO, consumer or View is not a model change.
export function sameModel(body, before, after) {
  const annotations = ["expectedRevision", "expectedSourceFieldsHash", "sourceFields", "sourceResponseDto"];
  const canonicalRows = (rows) => rows?.map(({ sourceFields, ...row }) => row);
  return Object.keys(body).every((key) => {
    if (annotations.includes(key)) return true;
    if (["requestDtos", "consumers", "views"].includes(key)) return equal(canonicalRows(before[key]), canonicalRows(after[key]));
    return equal(before[key], after[key]);
  });
}
