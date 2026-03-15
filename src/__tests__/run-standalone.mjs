#!/usr/bin/env node
/**
 * Standalone test runner — works without npm install.
 * Run: node src/__tests__/run-standalone.mjs
 *
 * This duplicates the vitest tests for environments where
 * npm install is not available (CI bootstrap, air-gapped, etc.)
 */

import { bcToMd } from "../lib/markdown/bc.js";
import { aggToMd } from "../lib/markdown/agg.js";
import { cmdToMd } from "../lib/markdown/cmd.js";
import { mvToMd } from "../lib/markdown/mv.js";
import { queryToMd } from "../lib/markdown/query.js";

let passed = 0;
let failed = 0;

function assert(condition, name) {
  if (condition) { console.log(`  ✅ ${name}`); passed++; }
  else { console.log(`  ❌ ${name}`); failed++; }
}

const emptyBc = () => ({
  name: "", purpose: "", classification: "", role: "",
  inbound: [], outbound: [], language: [], decisions: [],
  assumptions: [], dependencies: [],
});
const emptyAgg = () => ({
  name: "", createdWhen: "", endsWhen: "", description: "",
  valueObjects: [], transitions: [], invariants: [], policies: [],
  commands: [], events: [],
  tps: "", concurrency: "", onePerClient: "",
  eventsPerLife: "", lifetime: "", snapshots: "",
});
const emptyCmd = () => ({
  contextName: "", version: "1", endpoints: [], busEvents: [],
  requestDtos: [], responseDto: "{}",
});
const emptyMv = () => ({ contextName: "", views: [] });
const emptyQuery = () => ({
  contextName: "", version: "1", endpoints: [],
  responseDtos: [], consumers: [],
});

// ─── BC Canvas ──────────────────────────────────────────────────────
console.log("\n🧪 bcToMd — empty");
{
  const md = bcToMd(emptyBc());
  assert(md.includes("# Bounded Context Canvas: {Context}"), "placeholder title");
  assert(md.includes("## 1. Имя\n—"), "empty name → dash");
  assert(md.includes("[ ] Core Domain"), "core unchecked");
  assert(!md.includes("undefined"), "no undefined");
}

console.log("\n🧪 bcToMd — filled Chat");
{
  const md = bcToMd({
    name: "Chat", purpose: "Управление", classification: "core", role: "execution",
    inbound: [{ who: "UI", what: "Cmd", format: "HTTP" }],
    outbound: [{ whom: "N", what: "E", format: "Bus" }],
    language: [{ term: "Абонент", definition: "Клиент" }],
    decisions: [{ text: "R1" }], assumptions: [{ text: "A1" }],
    dependencies: [{ context: "N", type: "ClientSuppliers" }],
  });
  assert(md.includes("[x] Core Domain"), "core checked");
  assert(md.includes("[x] Execution"), "execution checked");
  assert(md.includes("| UI | Cmd | HTTP |"), "inbound row");
  assert(md.includes("**Абонент** — Клиент"), "UL term");
  assert(md.includes("| N | ClientSuppliers |"), "dependency");
}

// ─── Aggregate Canvas ───────────────────────────────────────────────
console.log("\n🧪 aggToMd — empty");
{
  const md = aggToMd(emptyAgg());
  assert(md.includes("# Aggregate Design Canvas: {Aggregate}"), "placeholder");
  assert(md.includes("## 6. Handled Commands"), "commands section");
  assert(!md.includes("undefined"), "no undefined");
}

console.log("\n🧪 aggToMd — Root VO flag");
{
  const md = aggToMd({
    ...emptyAgg(),
    valueObjects: [
      { name: "Root", props: "Id", isRoot: "Да" },
      { name: "Msg", props: "Text", isRoot: "Нет" },
    ],
  });
  assert(md.includes("**Root (Root)**: Id"), "root marked");
  assert(!md.includes("Root (Msg)"), "non-root clean");
}

console.log("\n🧪 aggToMd — transitions");
{
  const md = aggToMd({
    ...emptyAgg(),
    transitions: [{ from: "New", command: "Create", to: "Active" }],
  });
  assert(md.includes("New → [Create] → Active"), "transition format");
}

console.log("\n🧪 aggToMd — 10 commands");
{
  const commands = Array.from({ length: 10 }, (_, i) => ({
    name: `C${i}`, inputVo: `V${i}`, description: `D${i}`,
  }));
  const md = aggToMd({ ...emptyAgg(), commands });
  const rows = md.split("\n").filter((l) => l.startsWith("| C"));
  assert(rows.length === 10, `10 command rows (got ${rows.length})`);
}

// ─── Command API ────────────────────────────────────────────────────
console.log("\n🧪 cmdToMd — empty");
{
  const md = cmdToMd(emptyCmd());
  assert(md.includes("# Command API: {Context} v1"), "title");
  assert(md.includes("## Request DTO"), "request section");
  assert(!md.includes("undefined"), "no undefined");
}

console.log("\n🧪 cmdToMd — filled");
{
  const md = cmdToMd({
    contextName: "Chat", version: "1",
    endpoints: [{ method: "POST", uri: "/api/v1/chat", command: "Create", requestDto: "Req", state: "New" }],
    busEvents: [{ event: "E", command: "C", source: "S" }],
    requestDtos: [{ name: "Req", fields: "{}", voCorrelation: "Root" }],
    responseDto: "{}",
  });
  assert(md.includes("| POST | /api/v1/chat | Create | Req | New |"), "endpoint row");
  assert(md.includes("### Req"), "dto heading");
}

// ─── Materialized Views ─────────────────────────────────────────────
console.log("\n🧪 mvToMd — empty");
{
  const md = mvToMd(emptyMv());
  assert(md.includes("# Materialized Views: {Context}"), "title");
  assert(!md.includes("undefined"), "no undefined");
}

console.log("\n🧪 mvToMd — 2 views");
{
  const md = mvToMd({
    contextName: "Chat",
    views: [
      {
        tableName: "sessions", type: "Основная", queryApi: "", readModelClass: "RM",
        columns: [{ column: "id", dbType: "uuid", source: "E.Id", queryDto: "id" }],
        projections: [{ event: "Created", action: "INSERT", affected: "id" }],
        indexes: [{ text: "PK: id" }],
      },
      {
        tableName: "queue", type: "Убывающая", queryApi: "", readModelClass: "QRM",
        columns: [], projections: [{ event: "Dequeued", action: "DELETE", affected: "(del)" }],
        indexes: [],
      },
    ],
  });
  assert(md.includes("## 1. sessions"), "view 1 heading");
  assert(md.includes("## 2. queue"), "view 2 heading");
  assert(md.includes("| Dequeued | DELETE | (del) |"), "projection row");
}

// ─── Query API ──────────────────────────────────────────────────────
console.log("\n🧪 queryToMd — empty");
{
  const md = queryToMd(emptyQuery());
  assert(md.includes("# Query API: {Context} v1"), "title");
  assert(md.includes("## Потребители"), "consumers section");
  assert(!md.includes("undefined"), "no undefined");
}

console.log("\n🧪 queryToMd — filled");
{
  const md = queryToMd({
    contextName: "Chat", version: "1",
    endpoints: [{ method: "GET", uri: "/chat/{id}", description: "Det", responseDto: "R", mvSource: "t" }],
    responseDtos: [{ name: "R", fields: '"id": Guid' }],
    consumers: [{ consumer: "UI", endpoints: "/chat/{id}", purpose: "View" }],
  });
  assert(md.includes("| GET | /chat/{id} | Det | R | t |"), "endpoint row");
  assert(md.includes("| UI | /chat/{id} | View |"), "consumer row");
}

// ─── Cross-canvas correlation ───────────────────────────────────────
console.log("\n🧪 cross-canvas correlation");
{
  const cmdName = "SubscriberRequestQuestion";
  const evtName = "ChatSessionCreated";
  const aggMd = aggToMd({
    ...emptyAgg(),
    commands: [{ name: cmdName, inputVo: "R", description: "D" }],
    events: [{ name: evtName, changedVo: "R", when: "After" }],
  });
  const cmdMd = cmdToMd({
    ...emptyCmd(),
    endpoints: [{ method: "POST", uri: "/", command: cmdName, requestDto: "", state: "" }],
  });
  const mvMd = mvToMd({
    contextName: "Chat",
    views: [{
      tableName: "s", type: "", queryApi: "", readModelClass: "",
      columns: [], projections: [{ event: evtName, action: "INSERT", affected: "" }], indexes: [],
    }],
  });
  assert(aggMd.includes(cmdName) && cmdMd.includes(cmdName), "command correlates agg→cmd");
  assert(aggMd.includes(evtName) && mvMd.includes(evtName), "event correlates agg→mv");
}

// ─── Summary ────────────────────────────────────────────────────────
console.log(`\n${"═".repeat(50)}`);
console.log(`  ИТОГО: ${passed} passed, ${failed} failed из ${passed + failed}`);
console.log(`${"═".repeat(50)}\n`);
process.exit(failed > 0 ? 1 : 0);
