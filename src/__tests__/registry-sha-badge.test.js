/**
 * Бейдж витрины печатает SHA сборки из CI (@LM 8121390b).
 *
 * Зачем: имя бандла меняет минификатор, а sha коммита — нет. Поэтому «на сайте то, что мы думаем»
 * доказывается парой «сборка + sha», а не одним хешем файла. SHA приходит из workflow
 * (`VITE_BUILD_SHA: ${{ inputs.source_sha }}` в reusable-workflow; ранее `github.sha`)
 * и доезжает до клиента через `import.meta.env`.
 *
 * Мутации: убрать `VITE_BUILD_SHA` из workflow → красный; убрать якорь `data-registry-sha` → красный.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const REGISTRY = readFileSync(new URL("../canvases/ContextRegistry.jsx", import.meta.url), "utf8");
const WORKFLOW = readFileSync(new URL("../../.github/workflows/deploy.yml", import.meta.url), "utf8");

describe("Бейдж: SHA сборки из CI", () => {
  it("workflow передаёт sha коммита в сборку", () => {
    // `inputs.source_sha || github.sha` — тот же sha чекаута: reusable-вызов задаёт
    // source_sha, прямой push в main берёт github.sha; жёстко вшитый sha по-прежнему красный.
    expect(WORKFLOW).toMatch(/VITE_BUILD_SHA:\s*\$\{\{\s*(github\.sha|inputs\.source_sha(\s*\|\|\s*github\.sha)?)\s*\}\}/);
  });

  it("витрина печатает sha (первые 7 символов) с якорем data-registry-sha", () => {
    expect(REGISTRY).toMatch(/data-registry-sha/);
    expect(REGISTRY).toMatch(/import\.meta\.env\.VITE_BUILD_SHA/);
    expect(REGISTRY).toMatch(/slice\(0,\s*7\)/);
  });

  it("МУТАЦИЯ: бейдж не подставляет sha жёстко — только из окружения", () => {
    expect(REGISTRY).not.toMatch(/data-registry-sha[^\n]*sha:\s*[0-9a-f]{7}/);
  });
});
