import { describe, it, expect } from "vitest";
import { bcToMd } from "../lib/markdown/bc.js";
import { aggToMd } from "../lib/markdown/agg.js";
import { cmdToMd } from "../lib/markdown/cmd.js";
import { mvToMd } from "../lib/markdown/mv.js";
import { queryToMd } from "../lib/markdown/query.js";

// ─── Helpers ────────────────────────────────────────────────────────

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
  contextName: "", version: "1",
  endpoints: [], busEvents: [], requestDtos: [],
  responseDto: "{}",
});

const emptyMv = () => ({
  contextName: "", views: [],
});

const emptyQuery = () => ({
  contextName: "", version: "1",
  endpoints: [], responseDtos: [], consumers: [],
});

// ═══════════════════════════════════════════════════════════════════
// BC Canvas
// ═══════════════════════════════════════════════════════════════════

describe("bcToMd", () => {
  it("produces a valid skeleton for empty state", () => {
    const md = bcToMd(emptyBc());
    expect(md).toContain("# Bounded Context Canvas: {Context}");
    expect(md).toContain("## 1. Имя\n—");
    expect(md).toContain("[ ] Core Domain");
    expect(md).toContain("## 5. Входящая коммуникация");
    expect(md).toContain("## 10. Зависимости");
    expect(md).not.toContain("undefined");
  });

  it("renders all filled sections for Chat", () => {
    const md = bcToMd({
      name: "Chat",
      purpose: "Управление сессиями",
      classification: "core",
      role: "execution",
      inbound: [{ who: "UI", what: "Cmd", format: "HTTP" }],
      outbound: [{ whom: "Notif", what: "Evt", format: "Bus" }],
      language: [{ term: "Абонент", definition: "Клиент" }],
      decisions: [{ text: "Правило 1" }],
      assumptions: [{ text: "Допущение 1" }],
      dependencies: [{ context: "Notif", type: "ClientSuppliers" }],
    });

    expect(md).toContain("# Bounded Context Canvas: Chat");
    expect(md).toContain("[x] Core Domain");
    expect(md).toContain("[x] Execution");
    expect(md).toContain("| UI | Cmd | HTTP |");
    expect(md).toContain("| Notif | Evt | Bus |");
    expect(md).toContain("**Абонент** — Клиент");
    expect(md).toContain("- Правило 1");
    expect(md).toContain("| Notif | ClientSuppliers |");
  });

  it("preserves special characters", () => {
    const md = bcToMd({
      ...emptyBc(),
      name: "Test|Ctx",
      purpose: "Line1\nLine2",
    });
    expect(md).toContain("Test|Ctx");
    expect(md).toContain("Line1\nLine2");
    expect(md).not.toContain("undefined");
  });
});

// ═══════════════════════════════════════════════════════════════════
// Aggregate Canvas
// ═══════════════════════════════════════════════════════════════════

describe("aggToMd", () => {
  it("produces a valid skeleton for empty state", () => {
    const md = aggToMd(emptyAgg());
    expect(md).toContain("# Aggregate Design Canvas: {Aggregate}");
    expect(md).toContain("## 3. State Transitions");
    expect(md).toContain("## 6. Handled Commands");
    expect(md).toContain("## 7. Created Events");
    expect(md).not.toContain("undefined");
  });

  it("marks Root VO correctly", () => {
    const md = aggToMd({
      ...emptyAgg(),
      name: "Chat",
      valueObjects: [
        { name: "ChatRoot", props: "UserId", isRoot: "Да" },
        { name: "Message", props: "Text", isRoot: "Нет" },
      ],
    });
    expect(md).toContain("**Root (ChatRoot)**: UserId");
    expect(md).not.toContain("Root (Message)");
  });

  it("renders state transitions", () => {
    const md = aggToMd({
      ...emptyAgg(),
      transitions: [
        { from: "New", command: "Create", to: "Active" },
        { from: "Active", command: "Close", to: "Closed" },
      ],
    });
    expect(md).toContain("New → [Create] → Active");
    expect(md).toContain("Active → [Close] → Closed");
  });

  it("renders commands table", () => {
    const md = aggToMd({
      ...emptyAgg(),
      commands: [
        { name: "SubscriberRequestQuestion", inputVo: "Root, Msg", description: "Asked" },
      ],
    });
    expect(md).toContain("| SubscriberRequestQuestion | Root, Msg | Asked |");
  });

  it("renders events table", () => {
    const md = aggToMd({
      ...emptyAgg(),
      events: [
        { name: "SessionCreated", changedVo: "Root", when: "After Create" },
      ],
    });
    expect(md).toContain("| SessionCreated | Root | After Create |");
  });

  it("handles 10+ commands", () => {
    const commands = Array.from({ length: 10 }, (_, i) => ({
      name: `Cmd${i}`, inputVo: `VO${i}`, description: `D${i}`,
    }));
    const md = aggToMd({ ...emptyAgg(), commands });
    const rows = md.split("\n").filter((l) => l.startsWith("| Cmd"));
    expect(rows).toHaveLength(10);
  });
});

// ═══════════════════════════════════════════════════════════════════
// Command API
// ═══════════════════════════════════════════════════════════════════

describe("cmdToMd", () => {
  it("produces a valid skeleton", () => {
    const md = cmdToMd(emptyCmd());
    expect(md).toContain("# Command API: {Context} v1");
    expect(md).toContain("## HTTP-эндпоинты");
    expect(md).toContain("## Request DTO");
    expect(md).toContain("## Response DTO");
    expect(md).not.toContain("undefined");
  });

  it("renders endpoints and DTOs", () => {
    const md = cmdToMd({
      contextName: "Chat", version: "1",
      endpoints: [
        { method: "POST", uri: "/api/v1/chat", command: "Create", requestDto: "CreateReq", state: "New" },
      ],
      busEvents: [
        { event: "BotReply", command: "BotReplied", source: "Bot" },
      ],
      requestDtos: [
        { name: "CreateReq", fields: '{"text":"string"}', voCorrelation: "Message.Text" },
      ],
      responseDto: '{"result":"ok"}',
    });
    expect(md).toContain("| POST | /api/v1/chat | Create | CreateReq | New |");
    expect(md).toContain("| BotReply | BotReplied | Bot |");
    expect(md).toContain("### CreateReq");
    expect(md).toContain("Корреляция с VO: Message.Text");
  });
});

// ═══════════════════════════════════════════════════════════════════
// Materialized Views
// ═══════════════════════════════════════════════════════════════════

describe("mvToMd", () => {
  it("produces a valid skeleton", () => {
    const md = mvToMd(emptyMv());
    expect(md).toContain("# Materialized Views: {Context}");
    expect(md).toContain("## Обзор проекций");
    expect(md).not.toContain("undefined");
  });

  it("renders multiple views with columns and projections", () => {
    const md = mvToMd({
      contextName: "Chat",
      views: [
        {
          tableName: "chat_sessions", type: "Основная",
          queryApi: "GET /api/v1/chat/{id}", readModelClass: "SessionRM",
          columns: [{ column: "id", dbType: "uuid", source: "Event.Id", queryDto: "id" }],
          projections: [{ event: "Created", action: "INSERT", affected: "id" }],
          indexes: [{ text: "PK: id" }],
        },
        {
          tableName: "chat_queue", type: "Убывающая",
          queryApi: "GET /api/v1/chat/queue", readModelClass: "QueueRM",
          columns: [{ column: "id", dbType: "uuid", source: "Event.Id", queryDto: "id" }],
          projections: [
            { event: "Created", action: "INSERT", affected: "id" },
            { event: "Dequeued", action: "DELETE", affected: "(removed)" },
          ],
          indexes: [{ text: "PK: id" }],
        },
      ],
    });
    expect(md).toContain("## 1. chat_sessions");
    expect(md).toContain("## 2. chat_queue");
    expect(md).toContain("| Created | INSERT | id |");
    expect(md).toContain("| Dequeued | DELETE | (removed) |");
    expect(md).toContain("- PK: id");
  });
});

// ═══════════════════════════════════════════════════════════════════
// Query API
// ═══════════════════════════════════════════════════════════════════

describe("queryToMd", () => {
  it("produces a valid skeleton", () => {
    const md = queryToMd(emptyQuery());
    expect(md).toContain("# Query API: {Context} v1");
    expect(md).toContain("## HTTP-эндпоинты");
    expect(md).toContain("## Потребители");
    expect(md).not.toContain("undefined");
  });

  it("renders endpoints and consumers", () => {
    const md = queryToMd({
      contextName: "Chat", version: "1",
      endpoints: [
        { method: "GET", uri: "/api/v1/chat/{id}", description: "Details", responseDto: "DetailResp", mvSource: "chat_sessions" },
      ],
      responseDtos: [
        { name: "DetailResp", fields: '"id": Guid ← sessions.id' },
      ],
      consumers: [
        { consumer: "UI", endpoints: "/chat/{id}", purpose: "View session" },
      ],
    });
    expect(md).toContain("| GET | /api/v1/chat/{id} | Details | DetailResp | chat_sessions |");
    expect(md).toContain("### DetailResp");
    expect(md).toContain("| UI | /chat/{id} | View session |");
  });
});

// ═══════════════════════════════════════════════════════════════════
// Cross-canvas correlation
// ═══════════════════════════════════════════════════════════════════

describe("cross-canvas correlation", () => {
  it("aggregate commands appear in command API output", () => {
    const cmdName = "SubscriberRequestQuestion";
    const aggMd = aggToMd({ ...emptyAgg(), commands: [{ name: cmdName, inputVo: "R", description: "D" }] });
    const cmdMd = cmdToMd({ ...emptyCmd(), endpoints: [{ method: "POST", uri: "/api/v1/chat", command: cmdName, requestDto: "Req", state: "New" }] });
    expect(aggMd).toContain(cmdName);
    expect(cmdMd).toContain(cmdName);
  });

  it("aggregate events appear in MV projections", () => {
    const evtName = "ChatSessionCreated";
    const aggMd = aggToMd({ ...emptyAgg(), events: [{ name: evtName, changedVo: "Root", when: "After Create" }] });
    const mvMd = mvToMd({
      contextName: "Chat",
      views: [{
        tableName: "sessions", type: "Основная", queryApi: "", readModelClass: "RM",
        columns: [], projections: [{ event: evtName, action: "INSERT", affected: "all" }], indexes: [],
      }],
    });
    expect(aggMd).toContain(evtName);
    expect(mvMd).toContain(evtName);
  });
});
