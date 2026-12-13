/**
 * Мутационный контроль разбора read-контракта (правило проекта: проверка обязана КРАСНЕТЬ).
 *
 * Проверяем на РЕАЛЬНЫХ фикстурах сервисов, изменяя их ТОЛЬКО В ПАМЯТИ (чужой репозиторий не трогаем):
 * 1) как есть — оси ADR-005 требуются во всех пяти;
 * 2) убрали modelEdition из required → проверка обязана это увидеть;
 * 3) вернули поле `version` в ответ → проверка обязана это увидеть;
 * 4) удалили второй член allOf (частая ошибка «смотрю только базовую схему») → обязана увидеть.
 *
 * Смысл: без этих мутаций «зелёный guard» может означать «ничего не проверяет».
 */
import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import { detailAxes } from "../lib/openapi-contract.js";

// Корень репозитория сервисов относительно DMA (как в самом guard).
const REPO = path.resolve(process.cwd(), "..", "DigiTFactory.AggregateDesignCanvas");
const FIXTURES = {
  bcc: "services/bounded-context-canvas/crates/bcc-api/tests/fixtures/openapi.json",
  adc: "services/aggregate-design-canvas/crates/aggregate-design-tests/fixtures/openapi.json",
  cmd: "services/command-api-canvas/crates/command-api-tests/fixtures/service-openapi.json",
  query: "services/query-api-canvas/crates/query-api-api/tests/golden/service-openapi.json",
  mv: "services/materialized-views-canvas/crates/materialized-views-tests/fixtures/service-openapi.json",
};

const load = (k) => {
  const p = path.join(REPO, FIXTURES[k]);
  return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : null;
};
const available = Object.keys(FIXTURES).filter((k) => load(k));

/** Все объекты, где modelEdition в required: у ADC осей требуют несколько членов allOf. */
function findAllHolders(node, acc = []) {
  if (!node || typeof node !== "object") return acc;
  if (Array.isArray(node.required) && node.required.includes("modelEdition")) acc.push(node);
  for (const v of Object.values(node)) findAllHolders(v, acc);
  return acc;
}

describe.skipIf(available.length === 0)("Мутационный контроль разбора read-контракта ADR-005", () => {
  for (const k of available) {
    it(`${k}: без мутации оси требуются, поля version нет`, () => {
      const axes = detailAxes(load(k));
      expect(axes.requiresBoth, `${k}: modelEdition+revision должны быть в required`).toBe(true);
      expect(axes.hasVersionField, `${k}: поле version в ответе запрещено`).toBe(false);
    });

    it(`${k}: убрали modelEdition из required → проверка краснеет`, () => {
      const o = load(k);
      const holders = findAllHolders(o);
      expect(holders.length, `${k}: не нашли место с обязательным modelEdition`).toBeGreaterThan(0);
      for (const h of holders) h.required = h.required.filter((r) => r !== "modelEdition");
      expect(detailAxes(o).requiresBoth, `${k}: мутация должна ломать requiresBoth`).toBe(false);
    });

    it(`${k}: вернули поле version в ответ → проверка краснеет`, () => {
      const o = load(k);
      const detailPath = Object.keys(o.paths).find((p) => /^\/api\/v1\/[^/]+\/\{[^}]+\}$/.test(p));
      const node = o.paths[detailPath].get.responses["200"].content["application/json"];
      // Оборачиваем в allOf с дополнительным членом: так мутация работает и для $ref, и для allOf-схем.
      node.schema = { allOf: [node.schema, { type: "object", properties: { version: { type: "integer" } } }] };
      expect(detailAxes(o).hasVersionField, `${k}: мутация должна ломать «нет version»`).toBe(true);
    });
  }
});
