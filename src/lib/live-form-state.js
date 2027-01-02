import { initBC, initAgg, initCmd, initQuery, initMV } from "./schema";
import { detailToBcState } from "./registry-api";
import { bcSaveBlockers, bcStateToDocument } from "./commands-api";
import { detailToAggState } from "./agg-api";
import { commandPublishBlockers, cmdStateToDocument, detailToCmdState, isSemVer, uriNameError } from "./cmd-api";
import { detailToQueryState, queryDraftBlockers, queryPublishBlockers } from "./query-api";
import { detailToMvState, publishBlockers as mvPublishBlockers, VIEW_TYPES } from "./mv-api";

// Only the existing local form initialisers, detail mappers and validation functions are used here.
const forms = {
  bcc: [initBC, detailToBcState],
  adc: [initAgg, detailToAggState],
  cmd: [initCmd, detailToCmdState],
  qry: [initQuery, detailToQueryState],
  mv: [initMV, detailToMvState],
};

export function newForm(kind, bcc) {
  const [init] = forms[kind];
  const form = { ...init(), _designId: crypto.randomUUID() };
  // The writer binds the new document to the selected BCC. Its designId is NOT the child's ID.
  if (kind === "adc") Object.assign(form, { _aggregateKey: "", noEventsReason: "" });
  if (kind === "cmd" || kind === "qry" || kind === "mv") form.contextName = bcc?.name ?? "";
  if (kind === "cmd" || kind === "qry") {
    form.version = "1.0.0";
    if (!bcc) form.project = ""; // A standalone API has no parent from which to inherit the project.
  }
  if (kind === "qry") Object.assign(form, { uriName: "", noEndpointsReason: "" });
  return form;
}

export function formFromDetail(kind, detail) {
  const [, fromDetail] = forms[kind];
  // Some mappers retain references (e.g. MV indexes). Never let the editor mutate the readback.
  const editor = globalThis.structuredClone(detail);
  const state = fromDetail(editor);
  if (kind === "bcc") {
    if (detail.id && detail.boundedContextId && detail.id !== detail.boundedContextId) {
      throw new Error("В ответе указаны разные идентификаторы контекста.");
    }
    state._apiId = detail.id ?? detail.boundedContextId;
  }
  if (kind === "adc") state.noEventsReason = detail.noEventsReason ?? "";
  if (kind === "cmd" || kind === "qry") {
    state.project = detail.project ?? detail.sourceFields?.project ?? "";
    if (Object.hasOwn(detail, "routeProfile") || Object.hasOwn(detail, "schemaCatalog")) {
      state._readOnlyReason = "Этот формат API доступен только для чтения. Редактор не поддерживает его профиль маршрутов и каталог схем.";
    }
  }
  if (kind === "qry") {
    state.uriName = detail.uriName ?? "";
    state.noEndpointsReason = detail.noEndpointsReason ?? "";
  }
  return {
    ...state,
    _apiRevision: detail.revision ?? null,
    _modelEdition: detail.modelEdition ?? null,
    _sourceFields: editor.sourceFields ?? null,
    // Canonical data not represented by free-text controls (e.g. ADC states, CMD field sources).
    // Used only for reading, never as the body of a command.
    _saved: detail,
  };
}

const blank = (text) => !String(text ?? "").trim();
const tooLong = (text, max) => Array.from(text ?? "").length > max;

function contextBlockers(state, publish) {
  const errors = bcSaveBlockers(state);
  const doc = bcStateToDocument(state);
  if (!state._apiId && blank(state.project)) errors.push("Выберите проект для связи документов с контекстом.");
  if (blank(doc.name) || tooLong(doc.name, 120)) errors.push("Укажите имя контекста (1–120 символов).");
  if (publish) {
    if (blank(doc.purpose)) errors.push("Укажите назначение контекста.");
    if (!doc.classification || !doc.role) errors.push("Выберите классификацию и роль домена.");
    if (!doc.inbound.length && !doc.outbound.length) errors.push("Добавьте входящее или исходящее взаимодействие.");
    if (!doc.language.length) errors.push("Добавьте термин с определением.");
  }
  if ([...doc.inbound, ...doc.outbound].some((row) => Object.values(row).some(blank))) {
    errors.push("Заполните все поля начатых взаимодействий.");
  }
  if (doc.language.some((row) => blank(row.term) || blank(row.definition))) errors.push("Задайте термин и его определение.");
  if (doc.relationships.some((row) => blank(row.targetContext) || blank(row.pattern) || row.targetContext === doc.name)) {
    errors.push("Для связи нужны другой контекст и тип интеграции.");
  }
  return errors;
}

function aggregateBlockers(state, publish) {
  const errors = [];
  if (blank(state._aggregateKey) || tooLong(state._aggregateKey, 120)) errors.push("Укажите ключ агрегата (aggregateKey, 1–120 символов).");
  if (state._saved && state._aggregateKey !== state._saved.aggregateKey) errors.push("Ключ существующего агрегата неизменен.");
  if (blank(state.name) || tooLong(state.name, 160)) errors.push("Укажите имя агрегата (1–160 символов).");
  if (blank(state.createdWhen)) errors.push("Укажите условие создания агрегата (createdWhen).");
  if (state.onePerClient && !["Да", "Нет"].includes(state.onePerClient)) errors.push("Для одного клиента укажите «Да» или «Нет» либо оставьте поле пустым.");
  if (publish) {
    if (blank(state.description)) errors.push("Укажите описание агрегата.");
    if (state.valueObjects.filter((v) => !blank(v.name) && v.isRoot === "Да").length !== 1) errors.push("Укажите ровно один корневой объект-значение.");
    if (!state.commands.some((c) => !blank(c.name))) errors.push("Укажите хотя бы одну команду агрегата.");
    if (!state.events.some((e) => !blank(e.name)) && blank(state.noEventsReason)) errors.push("Укажите событие или причину отсутствия событий.");
  }
  return errors;
}

function apiBlockers(kind, state, publish) {
  const errors = [];
  if (!state._apiId && Object.hasOwn(state, "project") && blank(state.project)) errors.push("Выберите проект для API.");
  if (state._apiId && state.version !== state._apiVersionKey) errors.push("Изменить apiVersion нельзя. Создайте новый документ.");
  if (tooLong(state.noEndpointsReason, 400)) errors.push("Причина отсутствия маршрутов не должна превышать 400 символов.");
  const slugError = uriNameError(state.uriName);
  if (slugError) errors.push(slugError);
  if (kind === "qry") {
    // The current Query schema also permits an explicit reason for an empty read API.
    const declaredEmpty = !blank(state.noEndpointsReason) && !state.endpoints.some((e) => !blank(e.uri));
    errors.push(...(publish && !declaredEmpty ? queryPublishBlockers(state) : queryDraftBlockers(state)));
  } else {
    if (!isSemVer(state.version)) errors.push("Укажите apiVersion в формате SemVer, например 1.0.0.");
    if (cmdStateToDocument(state).endpoints.some((e) => e.method !== "POST" || blank(e.uri) || /\s/.test(e.uri))) {
      errors.push("Для команды укажите POST и URI без пробелов.");
    }
    if (publish) errors.push(...commandPublishBlockers(state));
  }
  return errors;
}

function viewBlockers(state, publish) {
  const errors = [];
  const names = new Set();
  if (!state.views.length) errors.push("Добавьте хотя бы одно представление.");
  for (const [i, view] of state.views.entries()) {
    if (blank(view.tableName) || names.has(view.tableName)) errors.push(`MV №${i + 1}: укажите уникальное имя таблицы.`);
    names.add(view.tableName);
    if (!VIEW_TYPES.includes(view.type) || blank(view.queryApi) || blank(view.readModelClass)) {
      errors.push(`MV №${i + 1}: укажите тип, Query API и класс модели чтения.`);
    }
  }
  for (const stored of state._storedViews ?? []) {
    if (!state.views.some((v) => v._viewKey === stored.viewKey && v.tableName === stored.tableName)) {
      errors.push(`Нельзя удалить или переименовать существующее представление ${stored.tableName}.`);
    }
  }
  if (publish) errors.push(...mvPublishBlockers(state));
  return errors;
}

// Form-only preflight. Rights, freshness, reason for deprecation and command execution belong to the host.
export function formBlockers(kind, state, action) {
  if (!state || !Object.hasOwn(forms, kind)) return ["Нет формы документа."];
  if (state._readOnlyReason) return [state._readOnlyReason];
  if (action === "start") {
    if (state._apiId || state._apiStatus) return ["Документ уже создан."];
    if (!state._designId) return ["Нужен designId нового документа."];
  } else {
    if (!state._apiId || !Number.isSafeInteger(state._apiRevision) || state._apiRevision < 0) return ["Нужен документ с актуальной ревизией."];
    const allowed = { save: ["Draft"], publish: ["Draft"], revise: ["Published"], deprecate: ["Draft", "Published"] };
    if (!allowed[action]?.includes(state._apiStatus)) return ["Действие недоступно в текущем статусе документа."];
    if (action === "revise" || action === "deprecate") return [];
  }
  const publish = action === "publish";
  if (kind === "bcc") return contextBlockers(state, publish);
  if (kind === "adc") return aggregateBlockers(state, publish);
  const errors = kind === "mv" ? viewBlockers(state, publish) : apiBlockers(kind, state, publish);
  if (kind !== "qry" && (blank(state.contextName) || tooLong(state.contextName, 160))) errors.push("Укажите имя контекста (1–160 символов).");
  return errors;
}
