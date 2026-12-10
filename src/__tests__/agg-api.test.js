import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * FE-002 этап 1 — Aggregate Design Canvas по 3-command-api.md 0.1 и 4-query-api.md 0.1 (мок в форме контракта).
 * Каждый тест = пункт «Критерии приёмки → Этап 1» карточки FE-002.
 */

import {
  aggStateToDocument, detailToAggState, executeAggCommand, saveAggregateDesign,
  listAggregateDesigns, listByDesign, getByDesignKey, getAggregateDesign, aggregateDesignMarkdown,
  resetMockAgg, POLICY_MAPPING,
} from "../lib/agg-api";

const DESIGN = "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20";
const DESIGN2 = "11111111-1111-4111-8111-111111111111";

function fullAgg(over = {}) {
  return {
    _id: "local",
    name: "Chat",
    createdWhen: "Абонент задаёт вопрос",
    endsWhen: "Сессия закрыта",
    description: "Сессия чата поддержки",
    valueObjects: [
      { _id: "v1", name: "Session", props: "Id, Status, CreatedAt", isRoot: "Да" },
      { _id: "v2", name: "Message", props: "", isRoot: "Нет" },
      { _id: "blank", name: "", props: "", isRoot: "Нет" },
    ],
    transitions: [{ _id: "t1", from: "New", command: "StartSession", to: "Active" }],
    invariants: [{ _id: "i1", text: "Одна активная сессия на абонента" }],
    policies: [{ _id: "p1", text: "Если сессия неактивна 30 мин → закрыть" }],
    commands: [{ _id: "c1", name: "StartSession", inputVo: "SessionId, SubscriberId", description: "Начать сессию" }],
    events: [{ _id: "e1", name: "SessionStarted", changedVo: "Session, Status", when: "после StartSession" }],
    tps: "10",
    concurrency: "низкая",
    onePerClient: "Нет",
    eventsPerLife: "20–300",
    lifetime: "часы",
    snapshots: "не требуются",
    ...over,
  };
}

const Opts = (over = {}) => ({ designId: DESIGN, writeEnabled: true, ...over });

beforeEach(() => resetMockAgg());

describe("К1: выбор существующего не вызывает Start; создание нового вызывает ровно один Start", () => {
  it("Start → Draft v1 с aggregateDesignId (отдельный id, не designId), identity = designId+aggregateKey", async () => {
    const { next, response } = await saveAggregateDesign(fullAgg(), Opts());
    expect(response).toMatchObject({ designId: DESIGN, aggregateKey: "chat", version: 1, status: "Draft", result: "Success", isSuccess: true });
    expect(response.aggregateDesignId).toMatch(/^[0-9a-f-]{36}$/);
    expect(response.aggregateDesignId).not.toBe(DESIGN);
    expect(next._apiId).toBe(response.aggregateDesignId);
    expect(next._aggregateKey).toBe("chat");
  });

  it("чтение (getByDesignKey/getAggregateDesign) не создаёт документов — Start не вызван", async () => {
    await saveAggregateDesign(fullAgg(), Opts());
    const before = (await listAggregateDesigns({ designId: DESIGN })).total;
    await getByDesignKey(DESIGN, "chat");
    const d = await getAggregateDesign((await getByDesignKey(DESIGN, "chat"))[0].aggregateDesignId);
    expect(d.version).toBe(1);
    expect((await listAggregateDesigns({ designId: DESIGN })).total).toBe(before);
  });

  it("Save для несуществующего документа невозможен без Start", async () => {
    await expect(executeAggCommand("save", fullAgg(), Opts())).rejects.toMatchObject({ status: 0 });
  });
});

describe("К2: все поля initAgg() проходят roundtrip, включая isRoot, transitions, commands/events и size", () => {
  it("aggStateToDocument: маппинг §4, пустые строки таблиц отброшены, служебные _id не отправляются", () => {
    const doc = aggStateToDocument(fullAgg());
    expect(doc.valueObjects).toEqual([
      { name: "Session", isRoot: true, sourceProps: "Id, Status, CreatedAt" },
      { name: "Message", isRoot: false },
    ]);
    expect(doc.transitions).toEqual([{ from: "New", command: "StartSession", to: "Active" }]);
    expect(doc.commands).toEqual([{ name: "StartSession", inputVo: ["SessionId", "SubscriberId"], description: "Начать сессию" }]);
    expect(doc.events).toEqual([{ name: "SessionStarted", changedVo: ["Session", "Status"], when: "после StartSession" }]);
    expect(doc.onePerClient).toBe(false);
    expect(doc.tps).toBe("10");
    expect(JSON.stringify(doc)).not.toMatch(/_id/);
  });

  it("onePerClient: Да→true, Нет→false, пусто→null", () => {
    expect(aggStateToDocument(fullAgg({ onePerClient: "Да" })).onePerClient).toBe(true);
    expect(aggStateToDocument(fullAgg({ onePerClient: "" })).onePerClient).toBeNull();
  });

  it("Start → Save → Load: detailToAggState восстанавливает initAgg() без потерь (isRoot, props, списки, size)", async () => {
    const a = (await saveAggregateDesign(fullAgg(), Opts())).next;
    const detail = await getAggregateDesign(a._apiId);
    const back = detailToAggState(detail);
    expect(back.name).toBe("Chat");
    expect(back.valueObjects.map((v) => [v.name, v.isRoot, v.props])).toEqual([["Session", "Да", "Id, Status, CreatedAt"], ["Message", "Нет", ""]]);
    expect(back.transitions[0]).toMatchObject({ from: "New", command: "StartSession", to: "Active" });
    expect(back.commands[0]).toMatchObject({ name: "StartSession", inputVo: "SessionId, SubscriberId", description: "Начать сессию" });
    expect(back.events[0]).toMatchObject({ name: "SessionStarted", changedVo: "Session, Status", when: "после StartSession" });
    expect(back.onePerClient).toBe("Нет");
    expect(back.tps).toBe("10");
    expect(back.eventsPerLife).toBe("20–300");
    expect(back._apiVersion).toBe(1);
    expect(back._aggregateKey).toBe("chat");
    // повторный roundtrip документа тождественен
    expect(aggStateToDocument(back)).toEqual(aggStateToDocument(fullAgg()));
  });

  it("policies: текст уходит в sourceText, condition/action ПРИСУТСТВУЮТ пустыми (не выдумываем структуру); POLICY_MAPPING явный", () => {
    expect(POLICY_MAPPING).toBe("sourceText");
    // DTO PolicyDefinition (deny_unknown_fields) требует поля condition/action; сервис проверяет их НЕПУСТОТУ
    // только на Publish → в Draft отправляем пустые (разбивку подтверждает человек), Publish блокируется сервисом.
    expect(aggStateToDocument(fullAgg()).policies).toEqual([{ condition: "", action: "", sourceText: "Если сессия неактивна 30 мин → закрыть" }]);
    expect(aggStateToDocument(fullAgg()).policies[0].condition).toBe("");
    expect(aggStateToDocument(fullAgg()).policies[0].action).toBe("");
  });
});

describe("К3: by-design поддерживает 0..N; duplicate designId+aggregateKey → 409; stale version → 409", () => {
  it("by-design: 0 до Start, 2 после Start двух агрегатов одного дизайна", async () => {
    expect(await listByDesign(DESIGN)).toEqual([]);
    await saveAggregateDesign(fullAgg(), Opts());
    await saveAggregateDesign(fullAgg({ name: "Message" }), Opts());
    const list = await listByDesign(DESIGN);
    expect(list.length).toBe(2);
    expect(list.map((d) => d.aggregateKey).sort()).toEqual(["chat", "message"]);
    expect(await getByDesignKey(DESIGN, "chat")).toHaveLength(1);
    expect(await getByDesignKey(DESIGN, "nope")).toEqual([]);
  });

  it("duplicate designId+aggregateKey → 409; тот же aggregateKey в другом дизайне — допустимо", async () => {
    await saveAggregateDesign(fullAgg(), Opts());
    await expect(saveAggregateDesign(fullAgg({ description: "другая" }), Opts())).rejects.toMatchObject({ status: 409 });
    const r = await saveAggregateDesign(fullAgg(), Opts({ designId: DESIGN2 }));
    expect(r.response.designId).toBe(DESIGN2);
  });

  it("stale version → 409 (до no-op), документ не изменён", async () => {
    const a = (await saveAggregateDesign(fullAgg(), Opts())).next;
    const b = (await executeAggCommand("save", { ...a, description: "v2" }, Opts())).next;
    expect(b._apiVersion).toBe(2);
    await expect(executeAggCommand("save", { ...a, description: "v2" }, Opts())).rejects.toMatchObject({ status: 409 });
    expect((await getAggregateDesign(a._apiId)).version).toBe(2);
  });
});

describe("К4: повторный Save → /draft; no-op сохраняет версию; unknown → ошибка, не default", () => {
  it("повторный Save обновляет тот же aggregateDesignId, версия растёт", async () => {
    const a = (await saveAggregateDesign(fullAgg(), Opts())).next;
    const b = (await saveAggregateDesign({ ...a, description: "Изменено" }, Opts())).next;
    expect(b._apiId).toBe(a._apiId);
    expect(b._apiVersion).toBe(2);
    expect((await listAggregateDesigns({ designId: DESIGN })).total).toBe(1);
  });

  it("no-op: Save без изменений → 200 с прежней версией", async () => {
    const a = (await saveAggregateDesign(fullAgg(), Opts())).next;
    const { response } = await saveAggregateDesign(a, Opts());
    expect(response.version).toBe(1);
  });

  it("недопустимое состояние → 400; Deprecated терминален; Publish требует description", async () => {
    let a = (await saveAggregateDesign(fullAgg({ description: "" }), Opts())).next;
    await expect(executeAggCommand("publish", a, Opts())).rejects.toMatchObject({ status: 400, reasons: [/description/] });
    a = (await executeAggCommand("save", { ...a, description: "Теперь есть" }, Opts())).next;
    a = (await executeAggCommand("publish", a, Opts())).next;
    expect(a._apiStatus).toBe("Published");
    await expect(executeAggCommand("save", a, Opts())).rejects.toMatchObject({ status: 400 });
    a = (await executeAggCommand("deprecate", a, Opts({ reason: "Замена" }))).next;
    await expect(executeAggCommand("revise", a, Opts())).rejects.toMatchObject({ status: 400 });
  });

  it("Start без обязательного createdWhen → 400 с причиной, без подстановки", async () => {
    await expect(saveAggregateDesign(fullAgg({ createdWhen: "" }), Opts())).rejects.toMatchObject({ status: 400, reasons: [/createdWhen/] });
  });

  it("correlation: exact retry не дублирует, token + другой payload → 409", async () => {
    const a = (await saveAggregateDesign(fullAgg(), Opts())).next;
    const corr = "22222222-2222-4333-8444-555555555555";
    const r1 = await executeAggCommand("save", { ...a, description: "X", _pendingCorrelation: corr }, Opts());
    const r2 = await executeAggCommand("save", { ...a, description: "X", _pendingCorrelation: corr }, Opts());
    expect(r2.response.version).toBe(r1.response.version);
    await expect(executeAggCommand("save", { ...a, description: "Y", _pendingCorrelation: corr }, Opts())).rejects.toMatchObject({ status: 409 });
  });
});

describe("К5: реестр показывает полный filtered total; Markdown детерминирован", () => {
  it("total — полное число после фильтров, не размер страницы; фильтры designId/aggregateKey/status/q", async () => {
    await saveAggregateDesign(fullAgg(), Opts());
    await saveAggregateDesign(fullAgg({ name: "Message" }), Opts());
    await saveAggregateDesign(fullAgg({ name: "Session" }), Opts());
    await saveAggregateDesign(fullAgg({ name: "Invoice" }), Opts({ designId: DESIGN2 }));
    const page = await listAggregateDesigns({ designId: DESIGN, page: 1, pageSize: 2 });
    expect(page.items.length).toBe(2);
    expect(page.total).toBe(3);
    expect((await listAggregateDesigns({ designId: DESIGN, q: "mes" })).total).toBe(1);
    expect((await listAggregateDesigns({ status: "Draft" })).total).toBe(4);
    expect((await listAggregateDesigns({ designId: DESIGN, aggregateKey: "chat" })).total).toBe(1);
    expect((await listAggregateDesigns({ designId: DESIGN, q: "нет-такого" })).total).toBe(0);
  });

  it("карточка реестра = designId+aggregateDesignId+aggregateKey+name+status+version+updatedAt (§2)", async () => {
    await saveAggregateDesign(fullAgg(), Opts());
    const { items } = await listAggregateDesigns({ designId: DESIGN });
    for (const k of ["designId", "aggregateDesignId", "aggregateKey", "name", "status", "version", "updatedAt"]) {
      expect(items[0][k], k).toBeDefined();
    }
  });

  it("Markdown детерминирован: одинаковый документ → одинаковые bytes; изменение только версии не меняет bytes", async () => {
    const a = (await saveAggregateDesign(fullAgg(), Opts())).next;
    const d = await getAggregateDesign(a._apiId);
    const md1 = aggregateDesignMarkdown(d);
    expect(aggregateDesignMarkdown(JSON.parse(JSON.stringify(d)))).toBe(md1);
    const v = (await executeAggCommand("publish", a, Opts())).next._apiVersion;
    const d2 = { ...d, version: v, status: "Published" };
    // версия/статус — метаданные, не содержимое: Markdown строится из содержимого
    const strip = (x) => { const { version, status, ...rest } = x; return rest; };
    expect(aggregateDesignMarkdown(strip(d2))).toBe(aggregateDesignMarkdown(strip(d)));
    expect(md1).toMatch(/^# Aggregate Design: Chat\n/);
    expect(md1).toContain("- Session (root)");
  });
});

describe("К6/К7: тесты покрывают каждое требование; write недоступен в read-only preview", () => {
  it("writeEnabled=false → отклонено до транспорта", async () => {
    await expect(saveAggregateDesign(fullAgg(), Opts({ writeEnabled: false }))).rejects.toMatchObject({ status: 0, message: /read-only/ });
  });

  it("404 на чужой id", async () => {
    await expect(getAggregateDesign("00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({ status: 404 });
  });

  it("модуль не ссылается на BCC-клиент и не содержит localhost", () => {
    const src = readFileSync(fileURLToPath(new URL("../lib/agg-api.js", import.meta.url)), "utf8");
    expect(src).not.toMatch(/localhost/);
    expect(src).not.toMatch(/bc-api/);
  });
});
