/**
 * API-клиент для BoundedContextCanvas микросервиса.
 *
 * Маппинг полей фронта (initBC) ↔ API:
 *   name          → technicalName
 *   purpose       → businessPurpose
 *   classification→ strategicClassification.domainType  (core→Core, supporting→Supporting, generic→Generic)
 *   role          → domainRole.roleType                 (execution→Execution, gateway→Gateway, analysis→Analysis)
 *   inbound       → publicInterface (direction: Inbound)
 *   outbound      → publicInterface (direction: Outbound)
 *   language[]    → language/terms
 *   decisions[]   → businessDecisions
 *   assumptions[] → assumptions
 *   dependencies[]→ relationships
 */

const DEFAULT_BASE = "http://localhost:5000";

function getBase() {
  return (localStorage.getItem("bcApi.baseUrl") || DEFAULT_BASE).replace(/\/+$/, "");
}

export function setApiBaseUrl(url) {
  localStorage.setItem("bcApi.baseUrl", url);
}

export function getApiBaseUrl() {
  return getBase();
}

async function api(method, path, body) {
  const url = `${getBase()}${path}`;
  const opts = {
    method,
    headers: { "Content-Type": "application/json" },
  };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(url, opts);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ title: res.statusText }));
    throw new Error(err.title || err.detail || `HTTP ${res.status}`);
  }
  return res.status === 204 ? null : res.json();
}

/* ── Classification value maps ─────────────────────────────────── */
const DOMAIN_TYPE_MAP = { core: "Core", supporting: "Supporting", generic: "Generic" };
const DOMAIN_TYPE_REV = Object.fromEntries(Object.entries(DOMAIN_TYPE_MAP).map(([k, v]) => [v, k]));

const ROLE_MAP = { execution: "Execution", gateway: "Gateway", analysis: "Analysis" };
const ROLE_REV = Object.fromEntries(Object.entries(ROLE_MAP).map(([k, v]) => [v, k]));

const INTEGRATION_MAP = {
  SharedKernel: "SharedKernel",
  Partners: "Partnership",
  ClientSuppliers: "CustomerSupplier",
  Conformist: "Conformist",
  AntiCorruptionLayer: "AnticorruptionLayer",
  OpenHostService: "OpenHostService",
  PublishedLanguage: "PublishedLanguage",
  SeparateWays: "SeparateWays",
};

const INTEGRATION_REV = Object.fromEntries(
  Object.entries(INTEGRATION_MAP).map(([k, v]) => [v, k])
);

/* ── 1. Create canvas ──────────────────────────────────────────── */
export async function createCanvas(data) {
  return api("POST", "/api/v1/bounded-context", {
    technicalName: data.name || "Unnamed",
    ownerTeam: "DMA-User",
    businessPurpose: data.purpose || "—",
  });
}

/* ── 2. Set strategic importance ───────────────────────────────── */
export async function setStrategicImportance(id, data) {
  return api("POST", `/api/v1/bounded-context/${id}/strategic-importance`, {
    domainType: DOMAIN_TYPE_MAP[data.classification] || "Core",
    businessModelRole: "RevenueGenerator",
    evolution: "CustomBuilt",
    roleType: ROLE_MAP[data.role] || "Execution",
    roleDescription: `${ROLE_MAP[data.role] || "Execution"} context`,
  });
}

/* ── 3. Set boundary (responsibilities from inbound/outbound) ── */
export async function setBoundary(id, data) {
  const responsibilities = [];
  (data.inbound || []).filter((r) => r.what).forEach((r) => {
    responsibilities.push({ description: `Inbound: ${r.what} (${r.who || "?"}, ${r.format || "?"})`, type: "Does" });
  });
  (data.outbound || []).filter((r) => r.what).forEach((r) => {
    responsibilities.push({ description: `Outbound: ${r.what} (${r.whom || "?"}, ${r.format || "?"})`, type: "Does" });
  });
  if (responsibilities.length === 0) return null;
  return api("POST", `/api/v1/bounded-context/${id}/boundary`, { responsibilities });
}

/* ── 4. Add language terms ─────────────────────────────────────── */
export async function addLanguageTerms(id, data) {
  const terms = (data.language || []).filter((t) => t.term);
  const results = [];
  for (const t of terms) {
    results.push(
      await api("POST", `/api/v1/bounded-context/${id}/language/terms`, {
        term: t.term,
        definition: t.definition || "—",
      })
    );
  }
  return results;
}

/* ── 5. Publish contract (inbound + outbound as public interface) */
export async function publishContract(id, data) {
  const items = [];
  (data.inbound || []).filter((r) => r.what).forEach((r) => {
    items.push({
      name: r.what,
      type: "Command",
      direction: "Inbound",
      linkedResponsibility: `Inbound: ${r.what}`,
    });
  });
  (data.outbound || []).filter((r) => r.what).forEach((r) => {
    items.push({
      name: r.what,
      type: "Event",
      direction: "Outbound",
      linkedResponsibility: `Outbound: ${r.what}`,
    });
  });
  if (items.length === 0) return null;
  return api("POST", `/api/v1/bounded-context/${id}/contract`, { items });
}

/* ── 6. Add business decisions ─────────────────────────────────── */
export async function addBusinessDecisions(id, data) {
  const decisions = (data.decisions || []).filter((d) => d.text);
  const results = [];
  for (const d of decisions) {
    results.push(
      await api("POST", `/api/v1/bounded-context/${id}/business-decisions`, {
        rule: d.text,
        rationale: "—",
      })
    );
  }
  return results;
}

/* ── 7. Add assumptions ────────────────────────────────────────── */
export async function addAssumptions(id, data) {
  const assumptions = (data.assumptions || []).filter((a) => a.text);
  const results = [];
  for (const a of assumptions) {
    results.push(
      await api("POST", `/api/v1/bounded-context/${id}/assumptions`, {
        statement: a.text,
        risk: "—",
      })
    );
  }
  return results;
}

/* ── 8. Add relationships (dependencies) ───────────────────────── */
export async function addRelationships(id, data) {
  const deps = (data.dependencies || []).filter((d) => d.context);
  const results = [];
  for (const d of deps) {
    results.push(
      await api("POST", `/api/v1/bounded-context/${id}/relationships`, {
        targetContextId: "00000000-0000-0000-0000-000000000000",
        targetContextName: d.context,
        direction: "Downstream",
        pattern: INTEGRATION_MAP[d.type] || "SeparateWays",
      })
    );
  }
  return results;
}

/* ── Full save (orchestrates all commands) ──────────────────────── */
export async function saveCanvasToApi(data) {
  // Step 1: create
  const created = await createCanvas(data);
  const id = created.aggregateId;

  // Step 2-8: parallel where possible
  await Promise.all([
    setStrategicImportance(id, data),
    setBoundary(id, data),
    publishContract(id, data),
  ]);

  // Sequential (each adds items one by one)
  await addLanguageTerms(id, data);
  await addBusinessDecisions(id, data);
  await addAssumptions(id, data);
  await addRelationships(id, data);

  return { id, version: created.version };
}

/* ── List canvases ─────────────────────────────────────────────── */
export async function listCanvases(params = {}) {
  const qs = new URLSearchParams(params).toString();
  return api("GET", `/api/v1/bounded-context${qs ? "?" + qs : ""}`);
}

/* ── Get canvas detail → map back to frontend state ────────────── */
export async function loadCanvasFromApi(id) {
  const d = await api("GET", `/api/v1/bounded-context/${id}`);
  return apiDetailToState(d);
}

function apiDetailToState(d) {
  const uid = () => Math.random().toString(36).slice(2, 9);
  return {
    _apiId: d.id,
    _apiVersion: d.version,
    name: d.technicalName || "",
    purpose: d.businessPurpose || "",
    classification: DOMAIN_TYPE_REV[d.strategicClassification?.domainType] || "",
    role: ROLE_REV[d.domainRole?.roleType] || "",
    inbound: (d.publicInterface || [])
      .filter((p) => p.direction === "Inbound")
      .map((p) => ({ _id: uid(), who: "", what: p.name || "", format: "" })),
    outbound: (d.publicInterface || [])
      .filter((p) => p.direction === "Outbound")
      .map((p) => ({ _id: uid(), whom: "", what: p.name || "", format: "" })),
    language: (d.language || []).map((t) => ({ _id: uid(), term: t.term || "", definition: t.definition || "" })),
    decisions: (d.businessDecisions || []).map((b) => ({ _id: uid(), text: b.rule || "" })),
    assumptions: (d.assumptions || []).map((a) => ({ _id: uid(), text: a.statement || "" })),
    dependencies: (d.relationships || []).map((r) => ({
      _id: uid(),
      context: r.targetContextName || "",
      type: INTEGRATION_REV[r.pattern] || "SeparateWays",
    })),
  };
}

/* ── Stats ──────────────────────────────────────────────────────── */
export async function getStats() {
  return api("GET", "/api/v1/bounded-context/stats");
}

/* ── Context Map graph ─────────────────────────────────────────── */
export async function getContextMap() {
  return api("GET", "/api/v1/bounded-context/relationships/graph");
}

/* ── Health check ──────────────────────────────────────────────── */
export async function checkConnection() {
  try {
    await api("GET", "/api/v1/bounded-context?page=1&pageSize=1");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}
