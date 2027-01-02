import { memo } from "react";
import BoundedContextCanvas from "../canvases/BoundedContextCanvas";
import AggregateCanvas from "../canvases/AggregateCanvas";
import CommandApiCanvas from "../canvases/CommandApiCanvas";
import QueryApiCanvas from "../canvases/QueryApiCanvas";
import MaterializedViewsCanvas from "../canvases/MaterializedViewsCanvas";
import { BC_PROJECTS } from "../lib/schema";
import Input from "./Input";

const canvases = {
  bcc: BoundedContextCanvas,
  adc: AggregateCanvas,
  cmd: CommandApiCanvas,
  qry: QueryApiCanvas,
  mv: MaterializedViewsCanvas,
};

// Native inputs clip long text. Also expose canonical fields the original editors flatten
// (e.g. VO cardinality, state machine, operation response, projection exceptions).
const fields = {
  bcc: ["name", "project", "subdomain", "purpose", "classification", "role", "inbound", "outbound", "language", "decisions", "assumptions", "relationships"],
  adc: ["name", "aggregateKey", "createdWhen", "endsWhen", "description", "states", "valueObjects", "transitions", "invariants", "policies", "commands", "events", "noEventsReason", "tps", "concurrency", "onePerClient", "eventsPerLife", "lifetime", "snapshots"],
  cmd: ["contextName", "apiVersion", "uriName", "routeProfile", "schemaCatalog", "endpoints", "noEndpointsReason", "busEvents", "requestDtos", "responseDto", "sourceResponseDto"],
  qry: ["contextName", "apiVersion", "uriName", "routeProfile", "schemaCatalog", "endpoints", "noEndpointsReason", "responseDtos", "consumers"],
  mv: ["contextName", "views"],
};

function FieldValue({ value }) {
  if (Array.isArray(value)) {
    if (!value.length) return "—";
    return (
      <ol className="list-decimal space-y-1 pl-5">
        {value.map((item, index) => <li className="border-b border-slate-100" key={index}><FieldValue value={item} /></li>)}
      </ol>
    );
  }
  if (value && typeof value === "object") {
    return (
      <dl className="divide-y divide-slate-100">
        {Object.entries(value).map(([field, item]) => (
          <div className="grid gap-1 py-1 md:grid-cols-[minmax(7rem,15%)_minmax(0,1fr)]" key={field}>
            <dt className="font-medium text-slate-500">{field}</dt>
            <dd className="whitespace-pre-wrap"><FieldValue value={item} /></dd>
          </div>
        ))}
      </dl>
    );
  }
  return value == null || value === "" ? "—" : String(value);
}

const SavedContent = memo(function SavedContent({ kind, detail, expanded }) {
  const values = {};
  for (const field of fields[kind]) {
    const value = kind === "bcc" && (field === "project" || field === "subdomain")
      ? detail[field] ?? detail.sourceFields?.[field]
      : detail[field];
    if (value != null) values[field] = value;
  }
  return (
    <details open={expanded} className="mb-3 rounded-lg border border-slate-200 bg-white p-3 text-sm [overflow-wrap:anywhere]">
      <summary className="cursor-pointer font-medium text-indigo-700">Все поля сохранённого документа без сокращений</summary>
      <FieldValue value={values} />
    </details>
  );
});

function IdentityFields({ kind, state, update, bcc }) {
  if (kind === "adc") {
    return (
      <div className="mb-3 grid gap-3 text-sm sm:grid-cols-2">
        <label>Ключ агрегата (aggregateKey)
          <Input value={state._aggregateKey} readOnly={Boolean(state._apiId)} maxLength={120}
            onChange={(value) => update({ ...state, _aggregateKey: value })} />
        </label>
        <label>Причина отсутствия событий
          <Input value={state.noEventsReason} onChange={(value) => update({ ...state, noEventsReason: value })} />
        </label>
      </div>
    );
  }
  if (kind !== "qry" && kind !== "cmd") return null;
  return (
    <div className="mb-3 flex flex-wrap gap-3 text-sm">
      {!bcc && (
        <label>Проект API
          {state._apiId ? <span className="ml-2 font-semibold">{state.project || "—"}</span> : (
            <select required value={state.project ?? ""} data-field="project"
              className="block rounded border border-slate-200 bg-slate-50 px-2 py-1.5"
              onChange={(event) => update({ ...state, project: event.target.value })}>
              <option value="">Выберите проект</option>
              {BC_PROJECTS.map((project) => <option key={project}>{project}</option>)}
            </select>
          )}
        </label>
      )}
      {kind === "qry" && <>
        <label className="flex-1">Сегмент маршрута (uriName)
          <Input value={state.uriName} maxLength={60} onChange={(value) => update({ ...state, uriName: value })} />
        </label>
        <label className="flex-1">Причина отсутствия GET-маршрутов
          <Input value={state.noEndpointsReason} maxLength={400}
            onChange={(value) => update({ ...state, noEndpointsReason: value })} />
        </label>
      </>}
    </div>
  );
}

export default function LiveForm({ kind, state, setState, readOnly = true, bcc, showToast }) {
  const Canvas = canvases[kind];
  if (!state || !Canvas) return null;
  if (state._readOnlyReason) {
    return (
      <div data-live-form={kind}>
        <p className="mb-2 text-sm text-amber-800">{state._readOnlyReason}</p>
        <SavedContent kind={kind} detail={state._saved} expanded />
      </div>
    );
  }
  const fixedVersion = Boolean(state._apiId) && (kind === "cmd" || kind === "qry");
  const update = (next) => {
    if (readOnly) return;
    if (state._apiId && (next._aggregateKey !== state._aggregateKey || (fixedVersion && next.version !== state.version))) {
      showToast?.("Идентификатор документа неизменен. Создайте новый документ.");
      return;
    }
    setState(next);
  };
  // Reset local row-editor modals on selection changes and on losing edit permission.
  return (
    <div key={`${kind}:${state._apiId ?? state._designId}:${readOnly}`} data-live-form={kind}>
      {state._saved && <SavedContent kind={kind} detail={state._saved} />}
      <fieldset disabled={readOnly}
        className={`min-w-0 overflow-x-auto ${readOnly ? "[&_button]:hidden [&_input]:text-slate-900 [&_textarea]:text-slate-900" : ""}`}>
        <div className="min-w-[48rem]">
          <IdentityFields kind={kind} state={state} update={update} bcc={bcc} />
          <Canvas data={state} setData={update} fixedVersion={fixedVersion} />
        </div>
      </fieldset>
    </div>
  );
}
