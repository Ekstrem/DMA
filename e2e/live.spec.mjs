/**
 * Live-режим @TE (TE-002): реальный стенд через Gravitee. Запуск ТОЛЬКО по env:
 *   E2E_LIVE=1 E2E_API_BASE_URL=<...до /api/v1> BCC_API_KEY_FILE=<файл ключа вне репо> npm run test:live
 * Приложение должно быть выдано с origin, разрешённым CORS на шлюзе (см. строку @DO):
 *   E2E_BASE_URL=http://127.0.0.1:5180/DMA/  (preview на порту 5180)
 * Клиент хранит bcApi.baseUrl УЖЕ С контекстным путём /api/v1/bounded-contexts (registry-api.js).
 * Ключ читается из файла и подставляется в localStorage ⚙-настроек; в репо и в отчёт не попадает.
 * Без env — понятный пропуск, не stack trace (DoD роли).
 */
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

const keyFile = process.env.BCC_API_KEY_FILE;
const apiBase = (process.env.E2E_API_BASE_URL || "").replace(/\/+$/, "");
const liveEnabled = process.env.E2E_LIVE === "1" && Boolean(keyFile) && Boolean(apiBase);

test.skip(!liveEnabled, "live-режим выключен: нужны E2E_LIVE=1, E2E_API_BASE_URL (до /api/v1) и BCC_API_KEY_FILE (файл ключа вне репо)");

test("live: реестр через Gravitee — метка preview · live, живой список, счётчик «Всего: N»", async ({ page }) => {
  const key = readFileSync(keyFile, "utf8").trim();
  await page.addInitScript(
    ([base, k]) => {
      // контекстный путь шлюза: Base URL клиента уже включает /api/v1/bounded-contexts
      localStorage.setItem("bcApi.baseUrl", `${base}/bounded-contexts`);
      localStorage.setItem("bcApi.apiKey", k);
    },
    [apiBase, key],
  );
  await page.goto("/");
  await expect(page.getByText("preview · live")).toBeVisible();
  await expect(page.getByText(/^Всего: [1-9]\d*$/)).toBeVisible({ timeout: 15000 });
  // в live внизу есть пометка о пробе записи
  await expect(page.getByText("Запись: доступность определяет шлюз (пробный POST)")).toBeVisible();
});

test("live: группа проекта и карточки из живого списка с колонками Статус/Версия", async ({ page }) => {
  const key = readFileSync(keyFile, "utf8").trim();
  await page.addInitScript(
    ([base, k]) => {
      localStorage.setItem("bcApi.baseUrl", `${base}/bounded-contexts`);
      localStorage.setItem("bcApi.apiKey", k);
    },
    [apiBase, key],
  );
  await page.goto("/");
  await expect(page.getByText("preview · live")).toBeVisible();
  const projectRow = page.locator("tr[data-registry-project]").first();
  await projectRow.click();
  await page.getByRole("button", { name: "Выбрать" }).first().click();
  // серверное состояние документа в панели (живой GET по designId)
  await expect(page.getByText(/· v\d+ · (Draft|Published|Deprecated)/).first()).toBeVisible({ timeout: 15000 });
});

test("live: проба записи — плашка панели отражает фактический ответ шлюза, не догадку", async ({ page }) => {
  const key = readFileSync(keyFile, "utf8").trim();
  await page.addInitScript(
    ([base, k]) => {
      localStorage.setItem("bcApi.baseUrl", `${base}/bounded-contexts`);
      localStorage.setItem("bcApi.apiKey", k);
    },
    [apiBase, key],
  );
  await page.goto("/");
  await page.getByRole("button", { name: "1. BC Canvas" }).click();
  // панель команд: ждём УСТОЯВШИЙСЯ вердикт пробы — read-only плашка ИЛИ активная кнопка записи
  const readOnly = page.getByText("read-only: шлюз принимает только GET");
  const save = page.getByRole("button", { name: /Сохранить черновик|Создать на сервере/ }).first();
  const writeVerdict = () => readOnly.isVisible().catch(() => false);
  await expect
    .poll(async () => (await writeVerdict()) || (await save.isEnabled()), { timeout: 15000 })
    .toBe(true);
});
