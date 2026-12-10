import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

/**
 * Опциональные снимки Command/Query/MV (03-ddd) в `npm run snapshot`:
 * пока файлов нет — шаг пропускается (Pages не ломается), когда появятся — данные попадут
 * в `src/data/{cmd,query,mv}-snapshot.json` и вкладки 3–5 смогут показывать материализованные
 * документы так же, как вкладка 2 показывает агрегат.
 *
 * Что тест НЕ проверяет: содержание самих документов 03-ddd (его даёт @AR/@LM) и разбор секций
 * в форму (появится вместе с данными); проверяется только конвейер снимка и его отказ на битой форме.
 */
const DMA = path.resolve(fileURLToPath(new URL("../", import.meta.url)), "..");

describe("снимки Command/Query/MV: опциональный шаг snapshot.mjs", () => {
  it("самопроверка скрипта: 12/12 (без файлов — пропуск, с файлами — данные, битая форма — отказ)", () => {
    const out = execFileSync(process.execPath, [path.resolve(DMA, "scripts/check-sections-snapshot.mjs")], { cwd: DMA, stdio: ["ignore", "pipe", "pipe"] }).toString();
    expect(out).toMatch(/12\/12 PASSED/);
  });

  it("шаг объявлен в package.json (повторяемо одной командой)", () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(DMA, "package.json"), "utf8"));
    expect(pkg.scripts["check:sections-snapshot"]).toBe("node scripts/check-sections-snapshot.mjs");
  });
});
