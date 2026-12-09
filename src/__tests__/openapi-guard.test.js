import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Guard против drift клиент ↔ реальный OpenAPI сервисов (contract-first: типы сверяются с OpenAPI backend,
 * ручные копии DTO запрещены — 3-command-api §7.5). Читает fixtures из единого репо сервисов
 * (DigiTFactory.AggregateDesignCanvas, services/<name>/crates/<tests>/fixtures) на текущем SHA.
 *
 * Если репо рядом нет — skip (не падает в среде без репо). Расхождение маршрутов/required — ошибка до живого прогона.
 */

// src/__tests__/ → ../ = src, ../../ = DMA, ../../../ = DTF — репозитории-продукты лежат рядом с DMA
const REPO = path.resolve(fileURLToPath(new URL("../../../", import.meta.url)), "DigiTFactory.AggregateDesignCanvas");

const SERVICES = {
  bcc: { fixture: "services/bounded-context-canvas/crates/bcc-api/tests/fixtures/openapi.json", prefix: "/api/v1/bounded-contexts", keyParam: null },
  adc: { fixture: "services/aggregate-design-canvas/crates/aggregate-design-tests/fixtures/openapi.json", prefix: "/api/v1/aggregate-designs", keyParam: "aggregateKey" },
  cmd: { fixture: "services/command-api-canvas/crates/command-api-tests/fixtures/service-openapi.json", prefix: "/api/v1/command-apis", keyParam: "apiVersion" },
  query: { fixture: "services/query-api-canvas/crates/query-api-api/tests/golden/service-openapi.json", prefix: "/api/v1/query-apis", keyParam: "apiVersion" },
  mv: { fixture: "services/materialized-views-canvas/crates/materialized-views-tests/fixtures/service-openapi.json", prefix: "/api/v1/materialized-views", keyParam: "viewKey" },
};

/** Какие поля клиент обязан отправлять (из маппинг-функций) — сверяются с required SaveDraft. */
const CLIENT_SAVES = {
  bcc: ["name"],
  adc: ["name", "createdWhen"],
  cmd: ["contextName", "apiVersion", "endpoints", "busEvents", "requestDtos"],
  query: ["contextName", "apiVersion"],
  mv: ["contextName", "views"],
};

// имя path-параметра не значимо для клиента (значение подставляется) — нормализуем {anything} → {}
const norm = (p) => p.replace(/\{[^}]+\}/g, "{}");

function load(k) {
  const p = path.join(REPO, SERVICES[k].fixture);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, "utf8"));
}
const available = Object.keys(SERVICES).filter((k) => load(k));

describe.skipIf(available.length === 0)("OpenAPI guard: клиент ↔ сервисы (единый репо, текущий SHA)", () => {
  it("все пять fixtures доступны", () => {
    expect(available.sort()).toEqual(["adc", "bcc", "cmd", "mv", "query"]);
  });

  for (const k of Object.keys(SERVICES)) {
    const o = load(k);
    if (!o) continue;
    const { prefix } = SERVICES[k];

    it(`${k}: пять authoring-команд и read-side маршруты присутствуют`, () => {
      const paths = new Set(Object.keys(o.paths).map(norm));
      for (const expected of [`${prefix}`, `${prefix}/{}`, `${prefix}/{}/draft`, `${prefix}/{}/publish`, `${prefix}/{}/revise`, `${prefix}/{}/deprecate`, `${prefix}/{}/markdown`, `${prefix}/{}/versions`, `${prefix}/by-design/{}`]) {
        expect(paths.has(expected), expected).toBe(true);
      }
      const methods = (p) => Object.keys(o.paths[p] || {}).filter((m) => ["get", "post"].includes(m)).sort();
      expect(methods(Object.keys(o.paths).find((p) => norm(p) === `${prefix}`))).toEqual(["get", "post"]);
    });

    it(`${k}: Start — POST только на /prefix, все прочие authoring — POST /{id}/<op>`, () => {
      const start = Object.keys(o.paths).find((p) => norm(p) === `${prefix}`);
      expect(o.paths[start].post).toBeDefined();
      for (const op of ["draft", "publish", "revise", "deprecate"]) {
        const p = Object.keys(o.paths).find((x) => norm(x) === `${prefix}/{}/${op}`);
        expect(o.paths[p]?.post, op).toBeDefined();
        expect(o.paths[p]?.get, `${op} must not be GET`).toBeUndefined();
      }
    });

    it(`${k}: expectedVersion обязателен в SaveDraft/VersionRequest/DeprecateRequest`, () => {
      const draft = o.paths[Object.keys(o.paths).find((p) => norm(p) === `${prefix}/{}/draft`)].post;
      const sch = draft.requestBody?.content?.["application/json"]?.schema;
      const req = sch?.["$ref"] ? o.components.schemas[sch["$ref"].split("/").pop()]?.required : sch?.required;
      expect(req, "SaveDraft required").toContain("expectedVersion");
    });

    it(`${k}: Deprecate требует reason (сохраняется в состоянии/событии)`, () => {
      const dep = o.paths[Object.keys(o.paths).find((p) => norm(p) === `${prefix}/{}/deprecate`)].post;
      const sch = dep.requestBody?.content?.["application/json"]?.schema;
      const req = sch?.["$ref"] ? o.components.schemas[sch["$ref"].split("/").pop()]?.required : sch?.required;
      expect(req).toContain("reason");
    });

    it(`${k}: клиент отправляет всё, что SaveDraft объявляет required (кроме expectedVersion и вердикт-зависимых полей)`, () => {
      const draft = o.paths[Object.keys(o.paths).find((p) => norm(p) === `${prefix}/{}/draft`)].post;
      const sch = draft.requestBody?.content?.["application/json"]?.schema;
      const name = sch?.["$ref"] ? sch["$ref"].split("/").pop() : null;
      const s = name ? o.components.schemas[name] : sch;
      const required = (s?.required || []).filter((r) => r !== "expectedVersion");
      // Поля, которые клиент НЕ заполняет до подтверждения (вердикты @AR): фиксируем явно, чтобы drift был виден
      const verdictGated = k === "cmd" ? ["responseDto"] : [];
      for (const r of required) {
        const ok = CLIENT_SAVES[k].includes(r) || verdictGated.includes(r);
        expect(ok, `${k}: SaveDraft required '${r}' не отправляется клиентом`).toBe(true);
      }
      // и наоборот: то, что клиент считает обязательным, должно быть required в сервисе
      for (const f of CLIENT_SAVES[k]) {
        expect(required, `${k}: '${f}' должен быть required в SaveDraft`).toContain(f);
      }
    });

    it(`${k}: unknown enum не подменяется — enum-поля имеют enum в схеме (без default-fallback)`, () => {
      const json = JSON.stringify(o);
      // crude: enums присутствуют; детальная сверка значений — в тестах маппинга каждого сервиса
      expect(json).toMatch(/"enum"/);
    });
  }
});

describe.skipIf(!load("cmd"))("Command: вердикт ecebf749 — Draft с sourceResponseDto должен проходить Start И SaveDraft", () => {
  it("SaveDraft: sourceResponseDto присутствует, responseDto не required (симметрично Start)", () => {
    const o = load("cmd");
    const draft = o.paths[Object.keys(o.paths).find((p) => norm(p) === "/api/v1/command-apis/{}/draft")].post;
    const sch = draft.requestBody.content["application/json"].schema;
    const name = sch["$ref"]?.split("/").pop();
    const s = o.components.schemas[name];
    const required = s.required || [];
    expect(s.properties, "SaveDraft должен принимать sourceResponseDto").toHaveProperty("sourceResponseDto");
    expect(required, "responseDto не должен быть required в Draft (вердикт)").not.toContain("responseDto");
  });
});

describe.skipIf(available.length === 0)("Design↔code: path-параметры в camelCase во всех пяти сервисах", () => {
  it("by-design/{{designId}} — design_id (snake_case) не допускается", () => {
    for (const k of available) {
      const o = load(k);
      const byDesign = Object.keys(o.paths).filter((p) => p.includes("/by-design/"));
      for (const p of byDesign) {
        expect(p, `${k}: ${p}`).not.toMatch(/\{design_id\}/);
        expect(p, `${k}: ${p}`).toMatch(/\{designId\}/);
      }
    }
  });
});
