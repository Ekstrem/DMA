/**
 * Live-режим @TE: реальный стенд через Gravitee. Запуск ТОЛЬКО по env:
 *   E2E_LIVE=1 E2E_BASE_URL=<стенд> BCC_API_KEY_FILE=<файл с ключом вне репо> npm run test:live
 * Ключ читается из файла и подставляется в localStorage ⚙-настроек; в репо и в отчёт не попадает.
 * Без BCC_API_KEY_FILE — понятный пропуск, не stack trace (DoD роли).
 */
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const keyFile = process.env.BCC_API_KEY_FILE;
const liveEnabled = process.env.E2E_LIVE === "1" && Boolean(keyFile);

test.skip(!liveEnabled, "live-режим выключен: нужны E2E_LIVE=1 и BCC_API_KEY_FILE (файл ключа вне репо)");

test("live: реестр через шлюз отдаёт документы, метка preview · live", async ({ page }) => {
  const key = readFileSync(keyFile, "utf8").trim();
  await page.addInitScript(
    ([k]) => {
      localStorage.setItem("bcApi.baseUrl", window.location.origin);
      localStorage.setItem("bcApi.apiKey", k);
    },
    [key],
  );
  await page.goto("/");
  await expect(page.getByText("preview · live")).toBeVisible();
  await expect(page.getByText("Всего:", { exact: false })).toBeVisible();
});
