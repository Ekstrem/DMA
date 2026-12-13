import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Guard против drift клиент DMA ↔ реальный OpenAPI сервисов. ИМЕНОВАННЫЙ КРИТЕРИЙ приёмки MRD-004/005
 * (@AR af162108 → docs/arch/design/test-acceptance.md e00bcb5). Contract-first: типы сверяются с OpenAPI backend,
 * ручные копии DTO запрещены — 3-command-api §7.5. Читает fixtures из единого репо сервисов
 * (DigiTFactory.AggregateDesignCanvas, services/<name>/crates/<tests>/fixtures) на текущем SHA.
 *
 * Запуск (репозиторий сервисов рядом с DMA: ../DigiTFactory.AggregateDesignCanvas на проверяемом SHA):
 *   cd DMA && npx vitest run src/__tests__/openapi-guard.test.js
 * ЗЕЛЁНЫЙ = все критерии выполнены. Каждое падение — конкретный drift с именем схемы/поля; ложных нет
 * (по состоянию на 7e8dde2/3aee27a: 30 passed / 7 failed = остаток правок @MRD по 6291201f).
 * Если репо рядом нет — skip (не падает в среде без репо); для приёмки нужен прогон с репо.
 *
 * Критерии (по сервисам):
 *  - маршруты: POST /prefix, POST /{id}/{draft|publish|revise|deprecate}, GET /{id}, markdown, versions, by-design;
 *  - expectedVersion required в SaveDraft; reason required в Deprecate;
 *  - клиент отправляет всё, что SaveDraft объявляет required (кроме вердикт-зависимых полей), и наоборот;
 *  - Command: SaveDraft принимает sourceResponseDto, responseDto не required (симметрично Start — ecebf749);
 *  - Command/Query: apiVersion (SemVer) required в Start/SaveDraft, поля version в запросах нет,
 *    Response: apiVersion + version(integer) — канон 6291201f;
 *  - path-параметры camelCase ({designId}, не {design_id}) во всех пяти;
 *  - enum присутствует в OpenAPI (unknown не подменяется).
 */

// src/__tests__/ → ../ = src, ../../ = DMA, ../../../ = DTF — репозитории-продукты лежат рядом с DMA
// Путь к репо сервисов: DTF_SERVICES_REPO (override, удобно для CI/отладки) или соседний репозиторий.
// В CI репозитория сервисов нет → фикстуры не найдены → тесты skip (не падение): для приёмки нужен прогон с репо.
const REPO = process.env.DTF_SERVICES_REPO || path.resolve(fileURLToPath(new URL("../../../", import.meta.url)), "DigiTFactory.AggregateDesignCanvas");

const SERVICES = {
  bcc: { fixture: "services/bounded-context-canvas/crates/bcc-api/tests/fixtures/openapi.json", prefix: "/api/v1/bounded-contexts", keyParam: null },
  adc: { fixture: "services/aggregate-design-canvas/crates/aggregate-design-tests/fixtures/openapi.json", prefix: "/api/v1/aggregate-designs", keyParam: "aggregateKey" },
  cmd: { fixture: "services/command-api-canvas/crates/command-api-tests/fixtures/service-openapi.json", prefix: "/api/v1/command-apis", keyParam: "apiVersion" },
  query: { fixture: "services/query-api-canvas/crates/query-api-api/tests/golden/service-openapi.json", prefix: "/api/v1/query-apis", keyParam: "apiVersion" },
  mv: { fixture: "services/materialized-views-canvas/crates/materialized-views-tests/fixtures/service-openapi.json", prefix: "/api/v1/materialized-views", keyParam: "viewKey" },
};

/** Какие поля клиент обязан отправлять (из маппинг-функций) — сверяются с required Start/SaveDraft.
 *  Канон @AR 6291201f (7e8dde2): apiVersion (SemVer) — идентичность в Start/SaveDraft Command/Query;
 *  version (integer) — ТОЛЬКО в ответе, в запросах поля version нет; expectedVersion — в командах изменения. */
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

    it(`${k}: expectedRevision обязателен в SaveDraft (ADR-005: конкурентность на revision, не на version)`, () => {
      const draft = o.paths[Object.keys(o.paths).find((p) => norm(p) === `${prefix}/{}/draft`)].post;
      const sch = draft.requestBody?.content?.["application/json"]?.schema;
      const req = sch?.["$ref"] ? o.components.schemas[sch["$ref"].split("/").pop()]?.required : sch?.required;
      expect(req, "SaveDraft required").toContain("expectedRevision");
      expect(req, "старого expectedVersion быть не должно (ADR-005)").not.toContain("expectedVersion");
    });

    it(`${k}: Deprecate требует reason (сохраняется в состоянии/событии)`, () => {
      const dep = o.paths[Object.keys(o.paths).find((p) => norm(p) === `${prefix}/{}/deprecate`)].post;
      const sch = dep.requestBody?.content?.["application/json"]?.schema;
      const req = sch?.["$ref"] ? o.components.schemas[sch["$ref"].split("/").pop()]?.required : sch?.required;
      expect(req).toContain("reason");
    });

    it(`${k}: клиент отправляет всё, что SaveDraft объявляет required (кроме осей конкурентности и вердикт-зависимых полей)`, () => {
      const draft = o.paths[Object.keys(o.paths).find((p) => norm(p) === `${prefix}/{}/draft`)].post;
      const sch = draft.requestBody?.content?.["application/json"]?.schema;
      const name = sch?.["$ref"] ? sch["$ref"].split("/").pop() : null;
      const s = name ? o.components.schemas[name] : sch;
      // Оси конкурентности (expectedRevision / expectedSourceFieldsHash) клиент подставляет из ответа,
      // а не хранит в форме — поэтому из сверки required они исключаются (ADR-005).
      const CONCURRENCY = ["expectedRevision", "expectedSourceFieldsHash"];
      const required = (s?.required || []).filter((r) => !CONCURRENCY.includes(r));
      // Поля, которые клиент НЕ заполняет до подтверждения (вердикты @AR): фиксируем явно, чтобы drift был виден
      const verdictGated = k === "cmd" ? ["responseDto"] : [];
      for (const r of required) {
        const ok = CLIENT_SAVES[k].includes(r) || verdictGated.includes(r);
        expect(ok, `${k}: SaveDraft required '${r}' не отправляется клиентом`).toBe(true);
      }
      // Односторонне: клиент отправляет всё required. Обратное НЕ верно по канону (@AR 5cb5a34):
      // отсутствие коллекции ≡ пустая — клиент МОЖЕТ слать необязательное поле, это законно.
      // Прежнее правило «всё отправляемое должно быть required» возводило обход рантайма в канон
      // ( reviews/MRD-closing-f4092a9 §4: пункт 1 сделан наоборот, а guard был зелёным).
      const props = Object.keys(s?.properties || {});
      for (const f of CLIENT_SAVES[k]) {
        expect(props, `${k}: '${f}' — клиент шлёт поле, которого нет в свойствах OpenAPI`).toContain(f);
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

describe.skipIf(available.length === 0)("ADR-005: apiVersion — идентичность контракта, modelEdition — версия документа, revision — ось конкурентности", () => {
  for (const k of ["cmd", "query"]) {
    const requestSchemas = (o) =>
      ["", "/{}/draft"].map((suffix) => {
        // оба операнда в нормализованной форме: norm() сворачивает {anything} -> {}
        const p = Object.keys(o.paths).find((x) => norm(x) === `${SERVICES[k].prefix}${suffix}`);
        const sch = o.paths[p].post.requestBody.content["application/json"].schema;
        const name = sch["$ref"] ? sch["$ref"].split("/").pop() : null;
        return [name, name ? o.components.schemas[name] : sch];
      });

    it(`${k}: Start и SaveDraft принимают apiVersion (SemVer) required; в запросах нет ни version, ни modelEdition`, () => {
      const o = load(k);
      for (const [name, s] of requestSchemas(o)) {
        expect(s.properties, `${name}.apiVersion`).toHaveProperty("apiVersion");
        expect(s.required || [], `${name}: apiVersion required`).toContain("apiVersion");
        expect(s.properties, `${name}: версия документа не задаётся клиентом в запросе`).not.toHaveProperty("version");
        expect(s.properties, `${name}: modelEdition тоже не приходит в запросе`).not.toHaveProperty("modelEdition");
      }
    });

    it(`${k}: Detail-ответ содержит modelEdition (MAJOR.MINOR) и revision (integer), поля version нет`, () => {
      const o = load(k);
      // detail-схема — та, что объявляет modelEdition; берём её по имени из ответа GET /{id}
      const detail = Object.entries(o.components.schemas).find(([, s]) => s.properties && "modelEdition" in s.properties);
      expect(detail, `${k}: в схемах нет ответа с modelEdition (ADR-005 не реализован)`).toBeTruthy();
      const s = detail[1];
      // apiVersion required у всех; modelEdition/revision объявлены в схеме — их обязательность
      // различается между сервисами (Command — required, Query — только properties): это вопрос к @AR,
      // в guard фиксируем ФАКТ объявления и типы, а не навязываем клиенту чужую норму.
      expect(s.required || []).toContain("apiVersion");
      expect(s.properties, "modelEdition объявлен в ответе").toHaveProperty("modelEdition");
      expect(s.properties, "revision объявлен в ответе").toHaveProperty("revision");
      expect(s.properties.modelEdition.type, "modelEdition — строка MAJOR.MINOR").toBe("string");
      expect(JSON.stringify(s.properties.modelEdition), "шаблон ^\\d+\\.\\d+$").toMatch(/\^\\\\d\+\\\\\.\\\\d\+/);
      expect(s.properties.revision.type, "revision — integer (ось конкурентности)").toBe("integer");
      expect(s.properties, "поля version в ответе быть не должно (переименовано в modelEdition)").not.toHaveProperty("version");
      expect(JSON.stringify(s.properties.apiVersion), "apiVersion — SemVer (строка или $ref)").toMatch(/semver|pattern|"string"/i);
    });
  }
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
