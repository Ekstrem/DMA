import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * FE-001, этап 1 — модуль пяти команд BCC по 3-command-api.md rev 0.5 (мок в форме контракта).
 * Каждый тест = пункт «Критерии приёмки → Этап 1» карточки FE-001.
 */

import {
  bcStateToDocument, executeCommand, saveCanvas, isWriteEnabled,
  resetMockCommands, createMockCommandStore, mockStartCanvas, mockSaveCanvasDraft,
  CommandError, describeCommandError,
} from "../lib/commands-api";

const DESIGN = "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20";

function fullBc(over = {}) {
  return {
    _id: "local-1", // служебное, не отправляется
    name: "Chat",
    purpose: "Управление обращениями",
    classification: "core",
    role: "execution",
    inbound: [{ _id: "x", who: "UI абонента", what: "SubscriberRequestQuestion", format: "HTTP POST" }, { _id: "blank", who: "", what: "", format: "" }],
    outbound: [{ _id: "y", whom: "Notification", what: "ChatSessionCreated", format: "Event Bus" }],
    language: [{ _id: "t", term: "Абонент", definition: "Клиент" }],
    decisions: [{ _id: "d", text: "Первая команда только для нового агрегата" }],
    assumptions: [{ _id: "a", text: "Одна активная сессия" }],
    dependencies: [{ _id: "r", context: "Notification", type: "ClientSuppliers" }, { _id: "u", context: "Bot", type: "Nope" }],
    ...over,
  };
}

const Opts = (over = {}) => ({ designId: DESIGN, writeEnabled: true, ...over });

beforeEach(() => resetMockCommands());
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("К1: модуль реализует все 5 команд; повторный Save обновляет тот же id; expectedRevision из документа", () => {
  it("Start → Draft v1, id = designId; ответ в форме Response DTO §5", async () => {
    const { next, response } = await saveCanvas(fullBc(), Opts());
    expect(response).toMatchObject({ aggregateId: DESIGN, designId: DESIGN, version: 1, status: "Draft", result: "Success", isSuccess: true });
    expect(next._apiId).toBe(DESIGN);
    expect(next._apiVersion).toBe(1);
    expect(next._designId).toBe(DESIGN);
  });

  it("повторный Save идёт в /draft того же id: тот же aggregateId, новая версия", async () => {
    const a = (await saveCanvas(fullBc(), Opts())).next;
    const b = (await saveCanvas({ ...a, purpose: "Изменено" }, Opts())).next;
    expect(b._apiId).toBe(a._apiId);
    expect(b._apiVersion).toBe(2);
  });

  it("Save без _apiId невозможен — сначала Start (expectedRevision не из списка)", async () => {
    await expect(executeCommand("save", fullBc(), Opts())).rejects.toMatchObject({ status: 0 });
  });

  it("Save требует version загруженного документа", async () => {
    const a = (await saveCanvas(fullBc(), Opts())).next;
    const { _apiVersion, ...noVersion } = a;
    await expect(executeCommand("save", noVersion, Opts())).rejects.toMatchObject({ status: 0 });
  });

  it("Publish → Published, Revise → Draft, Deprecate → Deprecated (version растёт)", async () => {
    let bc = (await saveCanvas(fullBc(), Opts())).next;
    bc = (await executeCommand("publish", bc, Opts())).next;
    expect(bc._apiStatus).toBe("Published");
    expect(bc._apiVersion).toBe(2);
    bc = (await executeCommand("revise", bc, Opts())).next;
    expect(bc._apiStatus).toBe("Draft");
    expect(bc._apiVersion).toBe(3);
    bc = (await executeCommand("deprecate", bc, Opts({ reason: "Объединён с Billing" }))).next;
    expect(bc._apiStatus).toBe("Deprecated");
    expect(bc._apiVersion).toBe(4);
  });

  it("state machine: Save/Publish/Revise/Deprecate из недопустимого состояния → 400; Revise из Deprecated запрещён", async () => {
    let bc = (await saveCanvas(fullBc(), Opts())).next;
    await expect(executeCommand("revise", bc, Opts())).rejects.toMatchObject({ status: 400 }); // Draft → Revise ✗
    bc = (await executeCommand("publish", bc, Opts())).next;
    await expect(executeCommand("save", bc, Opts())).rejects.toMatchObject({ status: 400 }); // Published → Save ✗
    await expect(executeCommand("publish", bc, Opts())).rejects.toMatchObject({ status: 400 }); // Published → Publish ✗
    bc = (await executeCommand("deprecate", bc, Opts({ reason: "x" }))).next;
    await expect(executeCommand("revise", bc, Opts())).rejects.toMatchObject({ status: 400 }); // Deprecated терминален
    await expect(executeCommand("save", bc, Opts())).rejects.toMatchObject({ status: 400 });
  });
});

describe("К2: sectional-клиент bc-api.js и ApiPanel удалены из репозитория", () => {
  it("файлы отсутствуют; App.jsx не ссылается на них", () => {
    const exists = (p) => { try { readFileSync(fileURLToPath(new URL(p, import.meta.url))); return true; } catch { return false; } };
    expect(exists("../lib/bc-api.js")).toBe(false);
    expect(exists("../components/ApiPanel.jsx")).toBe(false);
    const app = readFileSync(fileURLToPath(new URL("../App.jsx", import.meta.url)), "utf8");
    expect(app).not.toMatch(/import .*ApiPanel/);
    expect(app).not.toMatch(/from "\.\/lib\/bc-api"/);
  });
});

describe("К3: маппинг initBC() ↔ API по §4 — все поля, sourceFields, без подстановок", () => {
  it("поля документа, who/whom/format, relationships; служебные _id/_api* не отправляются", () => {
    const doc = bcStateToDocument(fullBc());
    expect(doc).toEqual({
      name: "Chat", purpose: "Управление обращениями", classification: "Core", role: "Execution",
      inbound: [{ who: "UI абонента", what: "SubscriberRequestQuestion", format: "HTTP POST" }], // пустая строка отброшена
      outbound: [{ whom: "Notification", what: "ChatSessionCreated", format: "Event Bus" }],
      language: [{ term: "Абонент", definition: "Клиент" }],
      decisions: [{ text: "Первая команда только для нового агрегата" }],
      assumptions: [{ text: "Одна активная сессия" }],
      relationships: [{ targetContext: "Notification", pattern: "CustomerSupplier" }, { targetContext: "Bot", pattern: "Nope" }],
    });
    expect(JSON.stringify(doc)).not.toMatch(/_id|_api/);
  });

  it("enum mapping только по таблице; неизвестное не подменяется (→ сервер 400), пустое не превращается в default", () => {
    const doc = bcStateToDocument(fullBc({ classification: "", role: "weird", dependencies: [{ context: "X", type: "SharedKernel" }, { context: "Y", type: "Partners" }, { context: "Z", type: "SeparateWays" }] }));
    expect(doc.classification).toBe("");
    expect(doc.role).toBe("weird");
    expect(doc.relationships.map((r) => r.pattern)).toEqual(["SharedKernel", "Partnership", "SeparateWays"]);
  });

  it("sourceFields (rev 0.5): передаётся в Start/SaveDraft, null не отправляется", () => {
    expect(bcStateToDocument(fullBc({ _sourceFields: { sourceRef: "Chat/03-ddd/BC-Messages" } })).sourceFields).toEqual({ sourceRef: "Chat/03-ddd/BC-Messages" });
    expect("sourceFields" in bcStateToDocument(fullBc())).toBe(false);
    expect("sourceFields" in bcStateToDocument(fullBc({ _sourceFields: null }))).toBe(false);
  });
});

describe("К4: общий designId сквозной — вкладка 1 различает «создан» (Start) и «загружен» (SaveDraft)", () => {
  it("без designId Start невозможен; после Start _designId = designId; повторный Save без изменений — no-op (версия та же), с изменением — SaveDraft", async () => {
    await expect(saveCanvas(fullBc(), Opts({ designId: null }))).rejects.toMatchObject({ status: 0 });
    const a = (await saveCanvas(fullBc(), Opts())).next;
    expect(a._designId).toBe(DESIGN);
    expect(a._apiId).toBeTruthy();
    const same = (await saveCanvas(a, Opts())).next;
    expect(same._apiId).toBe(a._apiId);
    expect(same._apiVersion).toBe(1); // no-op
    const b = (await saveCanvas({ ...a, purpose: "Правка" }, Opts())).next;
    expect(b._designId).toBe(DESIGN);
    expect(b._apiId).toBe(a._apiId);
    expect(b._apiVersion).toBe(2);
  });
});

describe("К5: no-op, stale → 409, retry по X-Correlation-Id, token с другим payload → 409", () => {
  it("no-op: Save без изменений → 200 с прежней версией", async () => {
    const a = (await saveCanvas(fullBc(), Opts())).next;
    const { next, response } = await saveCanvas(a, Opts());
    expect(response.version).toBe(1);
    expect(next._apiVersion).toBe(1);
  });

  it("изменение только sourceFields — тоже no-op (не входит в ContentHash)", async () => {
    const a = (await saveCanvas(fullBc({ _sourceFields: { a: 1 } }), Opts())).next;
    const { response } = await saveCanvas({ ...a, _sourceFields: { a: 2 } }, Opts());
    expect(response.version).toBe(1);
  });

  it("stale expectedRevision → 409, документ не изменён; проверяется до no-op", async () => {
    const a = (await saveCanvas(fullBc(), Opts())).next;
    const b = (await saveCanvas({ ...a, purpose: "v2" }, Opts())).next;
    await expect(executeCommand("save", a, Opts())).rejects.toMatchObject({ status: 409 }); // a._apiVersion = 1 (stale), даже если содержимое то же
    const c = (await executeCommand("save", { ...b, purpose: "v2" }, Opts())).next;
    // ADR-005: ось конкурентности — revision; после двух правок она равна 3 (Start=1, два Save), version — legacy-зеркало
    expect(c._apiRevision ?? c._apiVersion).toBe(3);
  });

  it("exact retry с тем же correlation → тот же результат, второй версии нет", async () => {
    const a = (await saveCanvas(fullBc(), Opts())).next;
    const corr = "11111111-2222-4333-8444-555555555555";
    const r1 = await executeCommand("save", { ...a, purpose: "X", _pendingCorrelation: corr }, Opts());
    const r2 = await executeCommand("save", { ...a, purpose: "X", _pendingCorrelation: corr }, Opts());
    expect(r2.response.version).toBe(r1.response.version);
    expect(r1.response.version).toBe(2);
  });

  it("token + другой payload → 409", async () => {
    const a = (await saveCanvas(fullBc(), Opts())).next;
    const corr = "11111111-2222-4333-8444-555555555556";
    await executeCommand("save", { ...a, purpose: "X", _pendingCorrelation: corr }, Opts());
    await expect(executeCommand("save", { ...a, purpose: "Y", _pendingCorrelation: corr }, Opts())).rejects.toMatchObject({ status: 409 });
  });

  it("duplicate designId при Start → 409", async () => {
    await saveCanvas(fullBc(), Opts());
    await expect(saveCanvas(fullBc({ purpose: "другой" }), Opts())).rejects.toMatchObject({ status: 409 });
  });
});

describe("К6: коды ошибок различимы; write недоступен в read-only preview", () => {
  it("404 — агрегат не найден", async () => {
    await expect(executeCommand("publish", fullBc({ _apiId: "ghost", _apiVersion: 1 }), Opts())).rejects.toMatchObject({ status: 404 });
  });

  it("describeCommandError: 409/404/403/401/400/0/5xx дают разные объяснения", () => {
    const d = (s, over = {}) => describeCommandError(new CommandError(s, "m", over));
    expect(d(409)).toMatch(/Конфликт/);
    expect(d(404)).toMatch(/не найден/);
    expect(d(403)).toMatch(/прав/);
    expect(d(401)).toMatch(/аутентификация/);
    expect(d(400, { reasons: ["Purpose required"] })).toMatch(/Purpose required/);
    expect(d(0)).toMatch(/Сеть/);
    expect(d(503)).toMatch(/HTTP 503/);
  });

  it("isWriteEnabled(false) → команда отклонена до вызова транспорта", async () => {
    expect(isWriteEnabled({ writeEnabled: false })).toBe(false);
    await expect(saveCanvas(fullBc(), Opts({ writeEnabled: false }))).rejects.toMatchObject({ status: 0, message: /read-only/ });
  });
});

describe("К7: мок в форме контракта — независимые хранилища и прямой доступ к командам", () => {
  it("createMockCommandStore даёт изолированное хранилище", () => {
    const s = createMockCommandStore();
    expect(s.docs.size).toBe(0);
    expect(s.correlations.size).toBe(0);
  });

  it("mockStartCanvas / mockSaveCanvasDraft напрямую: roundtrip документа", () => {
    const doc = bcStateToDocument(fullBc());
    const r = mockStartCanvas({ designId: DESIGN, ...doc });
    expect(r.version).toBe(1);
    const r2 = mockSaveCanvasDraft(DESIGN, { ...doc, purpose: "v2", expectedRevision: 1 });
    expect(r2.version).toBe(2);
  });
});
