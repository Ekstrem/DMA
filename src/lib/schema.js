import { uid } from "./uid.js";

// ─── Bounded Context Canvas ─────────────────────────────────────────

/** Известные проекты канона (1-bbc §«Проект и DTF»): XDiary / Chat / DTF. «—» = не указан. */
export const BC_PROJECTS = ["XDiary", "Chat", "DTF"];
export const BC_SUBDOMAIN_MAX = 120;

/** @returns {BCState} */
export const initBC = () => ({
  name: "",
  purpose: "",
  classification: "",
  role: "",
  // FE-021: поля владельца модели (канон 1-bbc «заполняется владельцем»). Хранятся в sourceFields документа,
  // в каноническую структуру не входят. «» = не указан (поле не отправляется).
  project: "",
  subdomain: "",
  inbound: [{ _id: uid(), who: "", what: "", format: "" }],
  outbound: [{ _id: uid(), whom: "", what: "", format: "" }],
  language: [{ _id: uid(), term: "", definition: "" }],
  decisions: [{ _id: uid(), text: "" }],
  assumptions: [{ _id: uid(), text: "" }],
  dependencies: [{ _id: uid(), context: "", type: "" }],
});

// ─── Aggregate Design Canvas ────────────────────────────────────────

/** @returns {AggState} */
export const initAgg = () => ({
  name: "",
  createdWhen: "",
  endsWhen: "",
  description: "",
  valueObjects: [{ _id: uid(), name: "", props: "", isRoot: "Нет" }],
  transitions: [{ _id: uid(), from: "", command: "", to: "" }],
  invariants: [{ _id: uid(), text: "" }],
  policies: [{ _id: uid(), text: "" }],
  commands: [{ _id: uid(), name: "", inputVo: "", description: "" }],
  events: [{ _id: uid(), name: "", changedVo: "", when: "" }],
  tps: "",
  concurrency: "",
  onePerClient: "",
  eventsPerLife: "",
  lifetime: "",
  snapshots: "",
});

// ─── Command API ────────────────────────────────────────────────────

/** @returns {CmdState} */
export const initCmd = () => ({
  contextName: "",
  version: "1",
  // FE-023: поля шестого SHA, редактируемые из формы (пусто = не задаём; сервис выведет из contextName)
  uriName: "",
  noEndpointsReason: "",
  endpoints: [
    { _id: uid(), method: "POST", uri: "", command: "", requestDto: "", state: "" },
  ],
  busEvents: [{ _id: uid(), event: "", command: "", source: "" }],
  requestDtos: [{ _id: uid(), name: "", fields: "", voCorrelation: "" }],
  responseDto:
    '{\n  "aggregateId": "Guid",\n  "version": "long",\n  "result": "Success | Exception | WithWarnings",\n  "reasons": "string[] | null"\n}',
});

// ─── Materialized Views ─────────────────────────────────────────────

/** @returns {MVState} */
export const initMV = () => ({
  contextName: "",
  views: [emptyView()],
});

export function emptyView() {
  return {
    _id: uid(),
    tableName: "",
    type: "",
    queryApi: "",
    readModelClass: "",
    columns: [{ _id: uid(), column: "", dbType: "", source: "", queryDto: "" }],
    projections: [{ _id: uid(), event: "", action: "", affected: "" }],
    indexes: [{ _id: uid(), text: "" }],
  };
}

// ─── Query API ──────────────────────────────────────────────────────

/** @returns {QueryState} */
export const initQuery = () => ({
  contextName: "",
  // apiVersion — SemVer (сервис отвечает 400 malformed identity на «1»): дефолт новой формы — валидный
  version: "1.0.0",
  endpoints: [
    { _id: uid(), method: "GET", uri: "", description: "", responseDto: "", mvSource: "" },
  ],
  responseDtos: [{ _id: uid(), name: "", fields: "" }],
  consumers: [{ _id: uid(), consumer: "", endpoints: "", purpose: "" }],
});
