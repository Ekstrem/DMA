import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import LiveForm from "../components/LiveForm";
import { formBlockers, formFromDetail, newForm } from "../lib/live-form-state";
import { BC_PROJECTS } from "../lib/schema";

const common = {
  status: "Draft", revision: 7, modelEdition: "2.1",
  sourceFields: { project: "DTF", internalAnnotation: "not-document-content" },
};
const bcc = {
  ...common, id: "context-id", designId: "context-design", name: "Ledger", purpose: "Проводки клиентов",
  classification: "Core", role: "Execution", inbound: [{ who: "UI", what: "AddEntry", format: "HTTP" }],
  language: [{ term: "Entry", definition: "Запись в журнале" }],
  relationships: [{ targetContext: "Billing", pattern: "Partnership" }],
};
const view = (tableName) => ({
  viewKey: tableName, tableName, type: "Основная", queryApi: "/api/v1/ledger", readModelClass: "LedgerRow",
  columns: [{ column: "entry_id", dbType: "uuid", source: "EntryCreated.Id", queryDto: "entryId" }],
  projections: [{ event: "EntryCreated", action: "INSERT", affected: ["entry_id"] }],
  projectionExceptions: [{ event: "AccountClosed", reason: "История сохраняется" }],
  indexDefinitions: [{ name: "pk_entries", kind: "PrimaryKey", columns: ["entry_id"] }],
  queryContract: { filters: [], sort: [], pagination: { defaultPageSize: 10, maxPageSize: 50 } },
});
const documents = {
  bcc,
  adc: {
    ...common, aggregateDesignId: "aggregate-id", designId: "agg-design", aggregateKey: "entry", name: "Entry",
    createdWhen: "Поступила проводка", description: "Операция клиента",
    states: [{ name: "Recorded", isTerminal: true, isInitial: false }],
    valueObjects: [{ name: "Entry", isRoot: true, attributes: [{ name: "amount", type: "decimal", required: true, cardinality: "1..n" }] }],
    commands: [{ name: "AddEntry", initialState: "New", inputVo: ["Entry"], description: "Записать" }],
    transitions: [{ from: "New", command: "AddEntry", to: "Recorded" }],
    events: [{ name: "EntryCreated", when: "AddEntry", changedVo: ["Entry"] }],
  },
  cmd: {
    ...common, commandApiId: "command-id", designId: "cmd-design", contextName: "Ledger", apiVersion: "1.1.3",
    endpoints: [{ method: "POST", uri: "/api/v1/ledger", command: "AddEntry", requestDto: "NewEntry", state: "New" }],
    requestDtos: [{ name: "NewEntry", fields: [{ name: "amount", type: "decimal", required: true, source: "body", voCorrelation: "Entry.Amount" }] }],
    responseDto: { aggregateId: "Guid", version: "long", result: "Success", reasons: "string[]", isSuccess: true },
  },
  qry: {
    ...common, queryApiId: "query-id", designId: "qry-design", contextName: "Ledger", apiVersion: "1.2.0", uriName: "ledger",
    endpoints: [{ method: "GET", uri: "/api/v1/ledger", description: "Записи", responseDto: "LedgerRow", mvSource: "entries" }],
    responseDtos: [{ name: "LedgerRow", fields: [{ name: "entryId", type: "Guid", sourceColumn: "entries.entry_id" }] }],
    consumers: [{ consumer: "ClientUI", purpose: "История", endpoints: ["/api/v1/ledger"] }],
  },
  mv: {
    ...common, materializedViewId: "views-id", designId: "views-design", contextName: "Ledger",
    views: [view("entries"), view("history")],
  },
};
const cases = [
  ["bcc", "context-id", ["Имя контекста", "Проводки клиентов", "Запись в журнале", "Billing"]],
  ["adc", "aggregate-id", ["State Transitions", "amount", "decimal", "Recorded", "1..n", "EntryCreated"]],
  ["cmd", "command-id", ["HTTP-эндпоинты", "NewEntry", "Entry.Amount", "isSuccess", "AddEntry"]],
  ["qry", "query-id", ["Структура Response DTO", "ClientUI", "entries.entry_id", "LedgerRow"]],
  ["mv", "views-id", ["MV #1: entries", "MV #2: history", "pk_entries", "История сохраняется", "EntryCreated.Id"]],
];

afterEach(() => vi.unstubAllGlobals());

describe("LiveForm: the five document editors", () => {
  it.each(cases)("%s: both modes render the complete document locally", (kind, id, fields) => {
    const request = vi.fn();
    const getItem = vi.fn();
    vi.stubGlobal("fetch", request);
    vi.stubGlobal("localStorage", { getItem });
    const detail = documents[kind];
    const state = formFromDetail(kind, detail);
    expect(state).toMatchObject({ _apiId: id, _designId: detail.designId, _apiRevision: 7, _modelEdition: "2.1", _apiStatus: "Draft" });
    for (const readOnly of [true, false]) {
      const output = renderToStaticMarkup(<LiveForm kind={kind} state={state} readOnly={readOnly} bcc={bcc} setState={vi.fn()} />);
      expect(output.includes('<fieldset disabled=""')).toBe(readOnly);
      for (const value of fields) expect(output).toContain(value);
      expect(output).not.toMatch(/not-document-content|<pre|Сохранить черновик|Настройки|снимок/);
    }
    expect(formBlockers(kind, state, "save")).toEqual([]);
    expect(formBlockers(kind, state, "publish")).toEqual([]);
    expect(request).not.toHaveBeenCalled();
    expect(getItem).not.toHaveBeenCalled();
  });

  it("maps BCC aliases, enum values, and revision, never silently accepting two different IDs", () => {
    const { id, ...detail } = bcc;
    const state = formFromDetail("bcc", { ...detail, boundedContextId: id, revision: 0 });
    expect(state).toMatchObject({ _apiId: id, _apiRevision: 0, classification: "core", role: "execution", project: "DTF" });
    expect(state.dependencies[0]).toMatchObject({ type: "Partners", context: "Billing" });
    expect(() => formFromDetail("bcc", { ...bcc, boundedContextId: "other" })).toThrow(/идентификаторы/);
  });

  it("exposes the ADC key for Start only and rejects a different identity on Save", () => {
    const state = formFromDetail("adc", documents.adc);
    const markup = renderToStaticMarkup(<LiveForm kind="adc" state={state} readOnly={false} setState={vi.fn()} />);
    expect(markup).toMatch(/aggregateKey\)<input[^>]*readonly=""/i);
    expect(formBlockers("adc", { ...state, _aggregateKey: "next" }, "save").join()).toMatch(/неизменен/);
  });

  it.each(["cmd", "qry"])("%s: unsupported route profiles can be inspected but not edited or published", (kind) => {
    const state = formFromDetail(kind, { ...documents[kind], routeProfile: "versioned-split-v1", schemaCatalog: [{ name: "Status", type: "string" }] });
    const markup = renderToStaticMarkup(<LiveForm kind={kind} state={state} readOnly={false} setState={vi.fn()} />);
    expect(markup).toContain("только для чтения");
    expect(markup).toContain("versioned-split-v1");
    expect(markup).toContain("Status");
    expect(markup).not.toContain("<input");
    for (const action of ["save", "publish"]) expect(formBlockers(kind, state, action)).toEqual([state._readOnlyReason]);
  });

  it("keeps edited MV structures separate from the server readback and prevents changing stored table identities", () => {
    const state = formFromDetail("mv", documents.mv);
    state.views[0]._indexDefinitions[0].columns.push("other");
    state.views[0]._queryContract.pagination.maxPageSize = 1;
    expect(documents.mv.views[0]).toEqual(view("entries"));
    state.views.pop();
    expect(formBlockers("mv", state, "save").join()).toContain("history");
  });
});

describe("Creating and validating documents", () => {
  it("uses a fresh design per Start and does not inherit the BCC identity", () => {
    const states = cases.map(([kind]) => newForm(kind, bcc));
    expect(new Set(states.map((state) => state._designId)).size).toBe(5);
    for (const state of states) {
      expect(state._designId).toMatch(/^[a-f0-9-]{36}$/);
      expect(state._apiId).toBeUndefined();
    }
    const [context, aggregate, command, query, views] = states;
    expect(formBlockers("bcc", { ...context, name: "New" }, "start").join()).toMatch(/проект/);
    expect(formBlockers("bcc", { ...context, name: "New", project: "DTF" }, "start")).toEqual([]);
    expect(formBlockers("adc", aggregate, "start").join()).toMatch(/aggregateKey/);
    expect(formBlockers("adc", { ...aggregate, name: "Line", _aggregateKey: "line", createdWhen: "Запрос" }, "start")).toEqual([]);
    for (const state of [command, query, views]) expect(state.contextName).toBe("Ledger");
    expect(formBlockers("mv", views, "start").length).toBeGreaterThan(0);
    expect(formBlockers("mv", { ...views, views: [view("entries")] }, "start")).toEqual([]);
  });

  it.each(["cmd", "qry"])("%s: a standalone API has an explicit owner and immutable version after Start", (kind) => {
    const form = newForm(kind, null);
    expect(form).toMatchObject({ project: "", contextName: "", version: "1.0.0" });
    const markup = renderToStaticMarkup(<LiveForm kind={kind} state={form} readOnly={false} bcc={null} setState={vi.fn()} />);
    for (const project of BC_PROJECTS) expect(markup).toContain(`>${project}</option>`);
    expect(formBlockers(kind, form, "start").join()).toMatch(/проект/);
    const draft = { ...form, contextName: "Standalone", project: "DTF" };
    expect(formBlockers(kind, draft, "start")).toEqual([]);
    expect(formBlockers(kind, { ...draft, version: "1" }, "start").join()).toMatch(/SemVer/);
    const state = formFromDetail(kind, documents[kind]);
    expect(state.project).toBe("DTF");
    expect(formBlockers(kind, { ...state, version: "2.0.0" }, "save").join()).toMatch(/apiVersion/);
  });

  it.each(cases)("%s: only Draft is editable, Published may be revised, Deprecated is terminal", (kind) => {
    const state = formFromDetail(kind, documents[kind]);
    const published = { ...state, _apiStatus: "Published" };
    const deprecated = { ...state, _apiStatus: "Deprecated" };
    for (const action of ["start", "save", "publish", "revise", "deprecate"]) {
      expect(formBlockers(kind, state, action).length === 0).toBe(["save", "publish", "deprecate"].includes(action));
      expect(formBlockers(kind, published, action).length === 0).toBe(["revise", "deprecate"].includes(action));
      expect(formBlockers(kind, deprecated, action).length).toBeGreaterThan(0);
    }
    expect(formBlockers(kind, { ...state, _apiRevision: null }, "save").length).toBeGreaterThan(0);
  });

  it.each(cases)("%s: an incomplete Draft cannot be published", (kind) => {
    const draft = { ...newForm(kind, bcc), _apiId: "existing", _apiRevision: 1, _apiStatus: "Draft" };
    draft._apiVersionKey = draft.version;
    expect(formBlockers(kind, draft, "publish").length).toBeGreaterThan(0);
  });
});
