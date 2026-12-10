import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Канон → DTO: обязательность полей запроса сверяется с КАНОНОМ, а не только спека ↔ DTO.
 *
 * Почему это нужно (reviews/MRD-closing-f4092a9 §4, @LM 0bbd68ac / @AR 66c83721): guard + parity
 * дали 47/47 на коммите c97b4c4, где пункт 1 был сделан НАОБОРОТ — DTO не ослаблен, а OpenAPI
 * required подогнан под DTO. Обе стороны согласованы и обе неверны канону; parity этого не видит
 * по построению. Третья сторона — сам канон:
 *
 *   @AR 5cb5a34, test-acceptance §1: «ОТСУТСТВИЕ коллекции в запросе эквивалентно пустой;
 *   Draft допускает неполноту, Publish требует полноты».
 *   Значит в DTO Start/SaveDraft коллекции-Vec должны иметь #[serde(default)] (или быть Option),
 *   а OpenAPI не должен требовать их в required.
 *
 * Читает Rust-структуры (serde default / Option), как parity, но сверяет с КАНОНИЧЕСКИМ правилом.
 * Репо сервисов: DTF_SERVICES_REPO или соседний репозиторий; без репо — skip (CI).
 */

const REPO = process.env.DTF_SERVICES_REPO || path.resolve(fileURLToPath(new URL("../../../", import.meta.url)), "DigiTFactory.AggregateDesignCanvas");

/** Канонические правила: какие поля-коллекции ДОЛЖНЫ быть опциональными в запросах автора. */
const CANON_RULES = [
  {
    service: "command",
    dto: "services/command-api-canvas/crates/command-api-internal-contracts/src/dto.rs",
    structs: {
      StartCommandApiRequest: ["endpoints", "bus_events", "request_dtos"],
      SaveCommandApiDraftRequest: ["endpoints", "bus_events", "request_dtos"],
    },
    openapi: "services/command-api-canvas/crates/command-api-tests/fixtures/service-openapi.json",
    schemas: ["StartCommandApiRequest", "SaveCommandApiDraftRequest"],
    canonRef: "@AR 5cb5a34 / test-acceptance §1: отсутствие коллекции ≡ пустая; Draft допускает неполноту",
  },
  {
    service: "query",
    dto: "services/query-api-canvas/crates/query-api-api/src/http.rs",
    structs: {
      StartQueryApiRequest: ["endpoints", "response_dtos", "consumers"],
      SaveQueryApiDraftRequest: ["endpoints", "response_dtos", "consumers"],
    },
    openapi: "services/query-api-canvas/crates/query-api-api/tests/golden/service-openapi.json",
    schemas: ["StartQueryApiRequest", "SaveQueryApiDraftRequest"],
    canonRef: "@AR 5cb5a34: то же правило для Query",
  },
];

/** Разбор `pub [ (crate) ] struct X { … }` → поле → { attrs } (атрибуты поля, дословно). */
function parseStructFieldAttrs(src, structName) {
  const re = new RegExp(`pub(?:\\s*\\([^)]*\\))?\\s+struct\\s+${structName}\\s*\\{`, "");
  const m = re.exec(src);
  if (!m) return null;
  let i = m.index + m[0].length;
  let depth = 1;
  while (i < src.length && depth > 0) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") depth -= 1;
    i += 1;
  }
  const body = src.slice(m.index + m[0].length, i - 1);
  const fields = {};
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
    const f = buf.match(/^(?:pub(?:\s*\([^)]*\))?\s+)?(\w+)\s*:\s*([\s\S]*?),\s*$/);
    if (f) fields[f[1]] = { attrs: attrs.join(" "), type: f[2].trim() };
    attrs = [];
    buf = "";
  }
  return fields;
}

const isOptionalInDto = (f) => /serde\([^)]*\bdefault\b/.test(f.attrs) || /^Option\s*</.test(f.type);
const load = (rel) => (fs.existsSync(path.join(REPO, rel)) ? fs.readFileSync(path.join(REPO, rel), "utf8") : null);
const available = CANON_RULES.filter((r) => load(r.dto) && load(r.openapi));

describe.skipIf(available.length === 0)("Канон → DTO: коллекции в запросах автора опциональны (5cb5a34)", () => {
  it("все структуры найдены (сверка не «прошла вхолостую»)", () => {
    for (const r of CANON_RULES) {
      const dto = load(r.dto);
      for (const s of Object.keys(r.structs)) expect(parseStructFieldAttrs(dto, s), `${r.service}.${s}`).not.toBeNull();
    }
  });

  for (const r of CANON_RULES) {
    for (const [structName, vecFields] of Object.entries(r.structs)) {
      it(`${r.service}.${structName}: поля-коллекции опциональны в DTO (#[serde(default)] или Option)`, () => {
        const fields = parseStructFieldAttrs(load(r.dto), structName);
        if (!fields) return;
        const violating = vecFields.filter((f) => fields[f] && !isOptionalInDto(fields[f]));
        expect(
          violating,
          `${structName}: коллекции обязательны в DTO — противоречит канону «отсутствие коллекции ≡ пустая» (${r.canonRef}). ` +
            "Именно это guard+parity не видят: OpenAPI required подгоняется под DTO, обе стороны согласованы и обе неверны канону."
        ).toEqual([]);
      });
    }

    it(`${r.service}: OpenAPI не требует коллекции в required (иначе спека подогнана под неверный DTO)`, () => {
      const spec = JSON.parse(load(r.openapi));
      for (const s of r.schemas) {
        const sch = spec.components.schemas[s];
        if (!sch) continue;
        const req = sch.required || [];
        const bad = req.filter((k) => ["endpoints", "busEvents", "requestDtos", "responseDtos", "consumers"].includes(k));
        expect(bad, `${s}: required содержит коллекции ${bad.join(", ")} — Draft должен допускать неполноту`).toEqual([]);
      }
    });
  }
});
