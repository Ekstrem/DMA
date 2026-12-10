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
 * Этот тест читает Rust-структуры запросов и сверяет их с OpenAPI на том же SHA:
 *   1) required в OpenAPI ⊆ required в DTO  — спека не требует того, что рантайм считает опциональным;
 *   2) required в DTO ⊆ required в OpenAPI  — спека не разрешает неполный запрос, который рантайм отвергнет;
 *   3) properties в OpenAPI ⊆ поля DTO       — спека не описывает полей, которых рантайм не знает
 *                                              (при deny_unknown_fields это 400 для честного потребителя).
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
];

const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

/** Разбор `pub struct X { … }`: имя поля в JSON, обязательность (serde(default), Option<…>). */
export function parseRustStructs(src) {
  const structs = new Map();
  const re = /pub\s+struct\s+(\w+)\s*\{/g;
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
    // настройки контейнера — в атрибутах перед struct
    const before = src.slice(Math.max(0, m.index - 240), m.index);
    const camelCaseContainer = /rename_all\s*=\s*"camelCase"/.test(before);

    const body = src.slice(re.lastIndex, i - 1);
    const fields = [];
    let attrs = [];
    let buf = "";
    for (const raw of body.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith("#[")) { attrs.push(line); continue; } // атрибут относится к следующему полю
      buf = buf ? `${buf} ${line}` : line;
      if (!buf.includes(":")) continue;
      // ждём запятую на верхнем уровне <…> (тип может быть многострочным)
      let angle = 0;
      let complete = false;
      for (const ch of buf) {
        if (ch === "<") angle += 1;
        else if (ch === ">") angle -= 1;
        else if (ch === "," && angle === 0) { complete = true; break; }
      }
      if (!complete) continue;
      const field = buf.match(/^pub\s+(\w+)\s*:\s*([\s\S]*?),\s*$/);
      if (field) {
        const attrStr = attrs.join(" ");
        const rename = attrStr.match(/rename\s*=\s*"([^"]+)"/);
        const hasDefault = /serde\([^)]*\bdefault\b/.test(attrStr);
        const isOption = /^\s*Option\s*</.test(field[2]);
        fields.push({
          rustName: field[1],
          jsonName: rename ? rename[1] : (camelCaseContainer ? camel(field[1]) : field[1]),
          required: !hasDefault && !isOption,
        });
      }
      attrs = [];
      buf = "";
    }
    structs.set(name, { name, fields });
  }
  return structs;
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
      const structs = parseRustStructs(load(t.dto));
      for (const s of t.schemas) {
        expect(spec.components.schemas[s], `${t.service}: схема ${s} в OpenAPI`).toBeTruthy();
        expect(structs.has(s), `${t.service}: структура ${s} в Rust`).toBe(true);
      }
    }
  });

  for (const t of TARGETS) {
    for (const schema of t.schemas) {
      it(`${t.service}.${schema}: required и поля OpenAPI совпадают с DTO`, () => {
        const spec = JSON.parse(load(t.openapi));
        const structs = parseRustStructs(load(t.dto));
        const oa = spec.components.schemas[schema];
        const dto = structs.get(schema);
        if (!oa || !dto) return; // покрыто тестом выше

        const oaRequired = new Set(oa.required || []);
        const oaProps = new Set(Object.keys(oa.properties || {}));
        const dtoRequired = new Set(dto.fields.filter((f) => f.required).map((f) => f.jsonName));
        const dtoNames = new Set(dto.fields.map((f) => f.jsonName));

        const requiredOnlyInOpenApi = [...oaRequired].filter((x) => !dtoRequired.has(x));
        const requiredOnlyInDto = [...dtoRequired].filter((x) => !oaRequired.has(x));
        const propsOnlyInOpenApi = [...oaProps].filter((x) => !dtoNames.has(x));

        expect(
          requiredOnlyInOpenApi,
          `${schema}: OpenAPI требует поля, которые DTO считает опциональными (потребитель по спеке получит 400)`
        ).toEqual([]);
        expect(
          requiredOnlyInDto,
          `${schema}: DTO требует поля, которых нет в required OpenAPI (спека разрешает неполный запрос)`
        ).toEqual([]);
        expect(
          propsOnlyInOpenApi,
          `${schema}: OpenAPI описывает поля, которых нет в DTO (при deny_unknown_fields это 400)`
        ).toEqual([]);
      });
    }
  }
});
