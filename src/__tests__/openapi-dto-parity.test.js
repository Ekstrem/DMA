import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Паритет «OpenAPI ⊆ DTO» — критерий, которого не хватало (@AR a0bcad70: без него класс
 * дефекта воспроизводится). Причина дефекта f4092a9: OpenAPI собран ВРУЧНУЮ в
 * `service_openapi.rs` / `openapi.rs`, а DTO живут отдельно; golden-тесты сверяли спеку с
 * собственными fixtures, поэтому расхождение с рантаймом было невидимо.
 *
 * Покрыты все четыре сервиса с write-командами (Command, Query, Materialized Views, Aggregate) —
 * @AR b1593f71: «ослабить DTO (#[serde(default)] на всех полях-Vec) … во всех сервисах».
 *
 * Сверка в обе стороны:
 *   1) required в OpenAPI ⊆ required в DTO  — спека не требует того, что рантайм считает опциональным;
 *   2) required в DTO ⊆ required в OpenAPI  — спека не разрешает неполный запрос, который рантайм отвергнет;
 *   3) properties в OpenAPI ⊆ поля DTO      — спека не описывает полей, которых рантайм не знает
 *                                             (при deny_unknown_fields это 400 для честного потребителя).
 *
 * Репо сервисов: DTF_SERVICES_REPO или соседний репозиторий. Без репо — skip (CI).
 */

const REPO = process.env.DTF_SERVICES_REPO || path.resolve(fileURLToPath(new URL("../../../", import.meta.url)), "DigiTFactory.AggregateDesignCanvas");

const TARGETS = [
  {
    service: "command",
    openapi: "services/command-api-canvas/crates/command-api-tests/fixtures/service-openapi.json",
    dto: "services/command-api-canvas/crates/command-api-internal-contracts/src/dto.rs",
    schemas: ["StartCommandApiRequest", "SaveCommandApiDraftRequest"],
  },
  {
    service: "query",
    openapi: "services/query-api-canvas/crates/query-api-api/tests/golden/service-openapi.json",
    dto: "services/query-api-canvas/crates/query-api-api/src/http.rs",
    schemas: ["StartQueryApiRequest", "SaveQueryApiDraftRequest"],
  },
  {
    service: "materialized-views",
    openapi: "services/materialized-views-canvas/crates/materialized-views-tests/fixtures/service-openapi.json",
    dto: "services/materialized-views-canvas/crates/materialized-views-api/src/http.rs",
    schemas: ["StartMaterializedViewRequest", "SaveMaterializedViewDraftRequest"],
  },
  {
    // @AR 58536dc9: проверить тот же риск «canonical как request» для BCC Start (только Start — по указанию @LM)
    service: "bounded-context",
    openapi: "services/bounded-context-canvas/crates/bcc-api/tests/fixtures/openapi.json",
    dto: "services/bounded-context-canvas/crates/bcc-api/src/dto.rs",
    schemas: ["StartCanvasRequest"],
  },
  {
    // ADC описывает схемы inline в путях (components.schemas отсутствует)
    service: "aggregate",
    openapi: "services/aggregate-design-canvas/crates/aggregate-design-tests/fixtures/openapi.json",
    dto: "services/aggregate-design-canvas/crates/aggregate-design-application/src/commands.rs",
    schemas: ["StartAggregateDesignRequest", "SaveAggregateDesignDraftRequest"],
    extraDto: ["services/aggregate-design-canvas/crates/aggregate-design-domain/src/model.rs"], // DocumentContent (flatten)
    inline: {
      StartAggregateDesignRequest: { path: "/api/v1/aggregate-designs", method: "post" },
      SaveAggregateDesignDraftRequest: { path: "/api/v1/aggregate-designs/{id}/draft", method: "post" },
    },
  },
];

const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/** Разбор `pub [ (crate) ] struct X { … }`: имя поля в JSON, обязательность (serde(default), Option<…>). */
export function parseRustStructs(src) {
  const structs = new Map();
  // pub struct / pub(crate) struct / pub(super) struct, `{` может быть на следующей строке
  const re = /pub(?:\s*\([^)]*\))?\s+struct\s+(\w+)\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    const name = m[1];
    let i = re.lastIndex;
    let depth = 1;
    while (i < src.length && depth > 0) {
      if (src[i] === "{") depth += 1;
      else if (src[i] === "}") depth -= 1;
      i += 1;
    }
    const before = src.slice(Math.max(0, m.index - 240), m.index);
    const camelCaseContainer = /rename_all\s*=\s*"camelCase"/.test(before);

    const body = src.slice(re.lastIndex, i - 1);
    const fields = [];
    let attrs = [];
    let buf = "";
    for (const raw of body.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith("#[")) { attrs.push(line); continue; }
      buf = buf ? `${buf} ${line}` : line;
      if (!buf.includes(":")) continue;
      let angle = 0;
      let complete = false;
      for (const ch of buf) {
        if (ch === "<") angle += 1;
        else if (ch === ">") angle -= 1;
        else if (ch === "," && angle === 0) { complete = true; break; }
      }
      if (!complete) continue;
      // поля бывают без `pub` (приватные поля pub(crate)-структур)
      const field = buf.match(/^(?:pub(?:\s*\([^)]*\))?\s+)?(\w+)\s*:\s*([\s\S]*?),\s*$/);
      if (field) {
        const attrStr = attrs.join(" ");
        const rename = attrStr.match(/\brename\s*=\s*"([^"]+)"/);
        const hasDefault = /serde\([^)]*\bdefault\b/.test(attrStr);
        const isOption = /^\s*Option\s*</.test(field[2]);
        const isFlatten = /serde\([^)]*\bflatten\b/.test(attrStr);
        const fieldType = field[2].trim().replace(/^Option\s*<\s*/, "").replace(/\s*>$/, "");
        fields.push({
          rustName: field[1],
          jsonName: rename ? rename[1] : (camelCaseContainer ? camel(field[1]) : field[1]),
          required: !hasDefault && !isOption,
          flatten: isFlatten,
          fieldType,
        });
      }
      attrs = [];
      buf = "";
    }
    structs.set(name, { name, fields });
  }
  return structs;
}

/** Развернуть #[serde(flatten)]: JSON-поля вложенной структуры лежат на верхнем уровне. */
function expandFlatten(structs, name, seen = new Set()) {
  const s = structs.get(name);
  if (!s || seen.has(name)) return [];
  seen.add(name);
  const out = [];
  for (const f of s.fields) {
    if (f.flatten) {
      const inner = structs.get(f.fieldType);
      out.push(...(inner ? expandFlatten(structs, f.fieldType, seen) : []));
    } else {
      out.push(f);
    }
  }
  return out;
}

/** Схема запроса: components.schemas[name] или inline по пути (ADC). */
function schemaOf(spec, t, name) {
  const direct = spec?.components?.schemas?.[name];
  if (direct) return direct;
  const loc = t.inline?.[name];
  if (loc) return spec?.paths?.[loc.path]?.[loc.method]?.requestBody?.content?.["application/json"]?.schema ?? null;
  return null;
}

const load = (rel) => {
  const p = path.join(REPO, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
};
const available = TARGETS.filter((t) => load(t.openapi) && load(t.dto));

describe.skipIf(available.length === 0)("OpenAPI ⊆ DTO: объявленный контракт не расходится с рантаймом", () => {
  it("все схемы запросов найдены в обоих источниках (сверка не «прошла вхолостую»)", () => {
    for (const t of TARGETS) {
      const spec = JSON.parse(load(t.openapi));
      const structs = parseRustStructs([t.dto, ...(t.extraDto || [])].map(load).join("\n"));
      for (const s of t.schemas) {
        expect(schemaOf(spec, t, s), `${t.service}: схема ${s} в OpenAPI`).toBeTruthy();
        expect(structs.has(s), `${t.service}: структура ${s} в Rust`).toBe(true);
      }
    }
  });

  for (const t of TARGETS) {
    for (const schema of t.schemas) {
      it(`${t.service}.${schema}: required и поля OpenAPI совпадают с DTO`, () => {
        const spec = JSON.parse(load(t.openapi));
        const structs = parseRustStructs([t.dto, ...(t.extraDto || [])].map(load).join("\n"));
        const oa = schemaOf(spec, t, schema);
        const dto = structs.get(schema);
        if (!oa || !dto) return; // покрыто тестом выше

        // flatten разворачиваем: поля вложенной структуры приходят на верхнем уровне JSON
        const dtoFields = expandFlatten(structs, schema);
        const oaRequired = new Set(oa.required || []);
        const oaProps = new Set(Object.keys(oa.properties || {}));
        const dtoRequired = new Set(dtoFields.filter((f) => f.required).map((f) => f.jsonName));
        const dtoNames = new Set(dtoFields.map((f) => f.jsonName));

        expect(
          [...oaRequired].filter((x) => !dtoRequired.has(x)),
          `${schema}: OpenAPI требует поля, которые DTO считает опциональными (потребитель по спеке получит 400)`
        ).toEqual([]);
        expect(
          [...dtoRequired].filter((x) => !oaRequired.has(x)),
          `${schema}: DTO требует поля, которых нет в required OpenAPI (спека разрешает неполный запрос)`
        ).toEqual([]);
        expect(
          [...oaProps].filter((x) => !dtoNames.has(x)),
          `${schema}: OpenAPI описывает поля, которых нет в DTO (при deny_unknown_fields это 400)`
        ).toEqual([]);
      });
    }
  }
});
