import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * FE-010 — редактор queryContract/indexDefinitions на вкладке MV.
 * Каждый тест = пункт «Критерии приёмки» карточки FE-010. Логика формы (маппинг, блокеры, enums) — в mv-api.js;
 * секция QueryContractSection использует те же функции, поэтому тестируется маппинг + контент секции.
 */

import {
  viewToDefinition, detailToMvState, executeMvCommand, saveMaterializedView, getMaterializedView,
  publishBlockers, publishReasons, resetMockMv, mvStateToDocument, legacyOfView,
  FILTER_OPERATORS, SORT_DIRECTIONS, INDEX_KINDS, emptyQueryContract,
} from "../lib/mv-api";

const DESIGN = "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20";
const Opts = (over = {}) => ({ designId: DESIGN, writeEnabled: true, ...over });

const QC = { filters: [{ field: "userId", column: "user_id", operator: "Eq" }], sort: [{ field: "createdAt", column: "created_at", direction: "DESC" }], pagination: { defaultPageSize: 20, maxPageSize: 100 } };
const IDX = [
  { name: "PK_chat_sessions", kind: "PrimaryKey", columns: ["id"] },
  { name: "IX_user_id", kind: "Filter", columns: ["user_id"] },
  { name: "IX_created_at", kind: "Sort", columns: ["created_at"] },
];

function mvWithContract() {
  return {
    contextName: "Chat",
    views: [{
      _id: "v1", tableName: "chat_sessions", type: "Основная", queryApi: "GET /api/v1/chat/{id}", readModelClass: "R",
      columns: [{ _id: "c1", column: "id", dbType: "uuid", source: "S.Id", queryDto: "id" }, { _id: "c2", column: "user_id", dbType: "uuid", source: "S.UserId", queryDto: "userId" }, { _id: "c3", column: "created_at", dbType: "timestamptz", source: "S.CreatedAt", queryDto: "createdAt" }],
      projections: [{ _id: "p1", event: "ChatSessionCreated", action: "INSERT", affected: "id, user_id, created_at" }],
      indexes: [{ _id: "i1", text: "PK: id" }],
      _queryContract: QC,
      _indexDefinitions: IDX,
    }],
  };
}

beforeEach(() => resetMockMv());

describe("К1: секция читает и пишет queryContract и indexDefinitions без потерь; indexes[]/sourceFields не затрагиваются", () => {
  it("viewToDefinition: _queryContract → queryContract, _indexDefinitions → indexDefinitions (приоритет над префиксным выводом)", () => {
    const def = viewToDefinition(mvWithContract().views[0]);
    expect(def.queryContract).toEqual(QC);
    expect(def.indexDefinitions).toEqual(IDX); // не PK_chat_sessions из «PK: id», а подтверждённые человеком
    expect(def.indexes).toEqual(["PK: id"]); // исходные строки не тронуты
    // legacy-текст больше не уходит per-view (DTO ждёт map, канон — строку): он собирается документным
    // mvSourceFieldsOf → document.sourceFields; проверяется в mv-source-fields.test.js
    expect("sourceFields" in def).toBe(false);
    expect(legacyOfView(mvWithContract().views[0]).join("\n")).toContain("affected");
  });

  it("Start → Save → Load → detailToMvState: roundtrip полей секции без потерь", async () => {
    const a = (await saveMaterializedView(mvWithContract(), Opts())).next;
    const back = detailToMvState(await getMaterializedView(a._apiId));
    expect(back.views[0]._queryContract).toEqual(QC);
    expect(back.views[0]._indexDefinitions).toEqual(IDX);
    expect(mvStateToDocument(back)).toEqual(mvStateToDocument(mvWithContract()));
  });

  it("пустой queryContract по схеме: filters/sort/pagination required, значений не выдумываем", () => {
    const qc = emptyQueryContract();
    expect(qc).toEqual({ filters: [], sort: [], pagination: { defaultPageSize: 20, maxPageSize: 100 } });
    expect(qc.pagination.maxPageSize).toBeLessThanOrEqual(100);
  });

  it("predicate индекса — необязательный: пустой не отправляется", () => {
    const v = mvWithContract().views[0];
    const def = viewToDefinition({ ...v, _indexDefinitions: [{ name: "IX", kind: "Filter", columns: ["a"], predicate: "x > 0" }] });
    expect(def.indexDefinitions[0].predicate).toBe("x > 0");
    const def2 = viewToDefinition({ ...v, _indexDefinitions: [{ name: "IX", kind: "Filter", columns: ["a"] }] });
    expect("predicate" in def2.indexDefinitions[0]).toBe(false);
  });
});

describe("К2: enum без fallback; неизвестное значение — ошибка, не подстановка", () => {
  it("enums секции совпадают со схемой", () => {
    expect(FILTER_OPERATORS).toEqual(["Eq", "In", "Range", "Like"]);
    expect(SORT_DIRECTIONS).toEqual(["ASC", "DESC"]);
    expect(INDEX_KINDS).toEqual(["PrimaryKey", "Unique", "Filter", "Sort", "FilterSort", "Trgm"]);
  });

  it("неизвестный operator/direction/kind не подменяется: уходит как есть → сервер 400", async () => {
    const bad = mvWithContract();
    bad.views[0]._queryContract = { ...QC, filters: [{ field: "x", column: "id", operator: "LIKE!!" }] };
    bad.views[0]._indexDefinitions = [{ name: "IX", kind: "Hash", columns: ["id"] }];
    await expect(saveMaterializedView(bad, Opts())).rejects.toMatchObject({ status: 400 });
  });

  it("неизвестный kind не подменяется на PrimaryKey для identity: Publish без PrimaryKey/Unique → 400", () => {
    const reasons = publishReasons({ viewKey: "k", tableName: "t", queryContract: QC, indexDefinitions: [{ name: "IX", kind: "Hash", columns: ["id", "user_id", "created_at"] }] });
    expect(reasons.some((r) => /requires a PK or UNIQUE index/.test(r))).toBe(true);
  });
});

describe("К3: Publish из DMA возможен только при заполненном queryContract; кнопка объясняет недостающее", () => {
  it("publishBlockers: пустой → нет queryContract, нет PK — перечисляет обе причины", () => {
    const b = publishBlockers({ contextName: "Chat", views: [{ ...mvWithContract().views[0], indexes: [{ _id: "i", text: "IX_x: id" }], _queryContract: null, _indexDefinitions: [] }] });
    expect(b.some((r) => /requires a PK or UNIQUE index/.test(r))).toBe(true);
    expect(b.some((r) => /requires queryContract/.test(r))).toBe(true);
  });

  it("publishBlockers: PK есть, queryContract нет → одна причина по queryContract", () => {
    const b = publishBlockers({ contextName: "Chat", views: [{ ...mvWithContract().views[0], _queryContract: null }] });
    expect(b).toHaveLength(1);
    expect(b[0]).toMatch(/requires queryContract/);
  });

  it("publishBlockers: queryContract есть, filter/sort не покрыты → причина с колонкой", () => {
    const b = publishBlockers({ contextName: "Chat", views: [{ ...mvWithContract().views[0], _indexDefinitions: [IDX[0]] }] });
    expect(b.some((r) => /filter on 'user_id' is not covered/.test(r))).toBe(true);
    expect(b.some((r) => /sort by 'created_at' is not covered/.test(r))).toBe(true);
  });

  it("publishBlockers: всё заполнено → пусто, и Publish проходит", async () => {
    expect(publishBlockers(mvWithContract())).toEqual([]);
    const a = (await saveMaterializedView(mvWithContract(), Opts())).next;
    expect((await executeMvCommand("publish", a, Opts())).next._apiStatus).toBe("Published");
  });

  it("publishBlockers не вызывает команду: документ на сервере не меняется", async () => {
    const a = (await saveMaterializedView(mvWithContract(), Opts())).next;
    publishBlockers({ ...a, views: a.views.map((v) => ({ ...v, _queryContract: null })) });
    expect((await getMaterializedView(a._apiId)).version).toBe(1);
  });
});

describe("К4/К5: named tests по каждому пункту; дизайн остальных вкладок не меняется", () => {
  it("секция — только на вкладке MV; остальные canvases не импортируют её", () => {
    const dir = fileURLToPath(new URL("../canvases/", import.meta.url));
    const users = ["BoundedContextCanvas", "AggregateCanvas", "CommandApiCanvas", "QueryApiCanvas"]
      .filter((n) => readFileSync(`${dir}${n}.jsx`, "utf8").includes("QueryContractSection"));
    expect(users).toEqual([]);
    expect(readFileSync(`${dir}MaterializedViewsCanvas.jsx`, "utf8")).toMatch(/<QueryContractSection/);
  });

  it("секция использует enums из mv-api (единый источник со схемой), не локальные копии", () => {
    const src = readFileSync(fileURLToPath(new URL("../canvases/QueryContractSection.jsx", import.meta.url)), "utf8");
    expect(src).toMatch(/from "\.\.\/lib\/mv-api"/);
    expect(src).not.toMatch(/export const (FILTER_OPERATORS|SORT_DIRECTIONS|INDEX_KINDS)/);
  });
});
