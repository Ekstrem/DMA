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
  await page.goto("");
  await expect(page.getByText("preview · live")).toBeVisible();
  await expect(page.getByText(/^Контекстов: \d+/).first()).toBeVisible({ timeout: 20000 });
  await expect(page.getByText(/^записей: \d+/).first()).toBeVisible({ timeout: 20000 });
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
  await page.goto("");
  await expect(page.getByText("preview · live")).toBeVisible();
  const projectRow = page.locator("tr[data-registry-project]").first();
  await expect(projectRow).toBeVisible({ timeout: 25000 });
  await projectRow.click();
  await page.getByRole("button", { name: "Выбрать" }).first().click();
  // серверное состояние документа в панели (живой GET по designId)
  await expect(page.getByText(/на сервере: [0-9a-f]{8}… · v[\d.]* · (Draft|Published|Deprecated)/).first())
    .toBeVisible({ timeout: 25000 });
});

test("live: клиент листает реестр кусками ≤100 и не получает 400 (@AR add14926)", async ({ page }) => {
  const key = readFileSync(keyFile, "utf8").trim();
  await page.addInitScript(
    ([base, k]) => {
      localStorage.setItem("bcApi.baseUrl", `${base}/bounded-contexts`);
      localStorage.setItem("bcApi.apiKey", k);
    },
    [apiBase, key],
  );
  const listCalls = [];
  page.on("response", (resp) => {
    const url = resp.url();
    if (!url.includes("/bounded-contexts")) return;
    const u = new URL(url);
    if (u.pathname.includes("/bounded-contexts/")) return; // detail не считаем
    listCalls.push({
      page: u.searchParams.get("page"),
      pageSize: u.searchParams.get("pageSize"),
      status: resp.status(),
      url,
    });
  });
  await page.goto("");
  await expect(page.getByText("preview · live")).toBeVisible();
  await expect(page.getByText(/^Контекстов: \d+/).first()).toBeVisible({ timeout: 25000 });
  await page.waitForTimeout(1500);
  const tooBig = listCalls.filter((c) => Number(c.pageSize) > 100);
  const bad = listCalls.filter((c) => c.status === 400);
  const okPages = listCalls.filter((c) => Number(c.pageSize) <= 100 && c.status === 200);
  // диагностика в вывод — чтобы красный был читаемым
  console.log(
    "list-запросы: " +
      listCalls
        .map((c) => `p${c.page ?? "—"}/ps${c.pageSize ?? "—"}:${c.status}`)
        .join(", "),
  );
  expect(tooBig, `запросы с pageSize>100: ${tooBig.map((c) => c.pageSize).join(",")}`).toHaveLength(0);
  expect(bad, `ответы 400: ${bad.map((c) => c.pageSize).join(",")}`).toHaveLength(0);
  if (process.env.E2E_CONTOUR === "1") {
    console.log(`контур: страниц списка ${okPages.length} (данных нет — норма)`);
    return;
  }
  const expectRecords = Number(process.env.E2E_EXPECT_RECORDS || "100");
  if (expectRecords > 100) {
    expect(okPages.length, "нужно ≥2 страницы при total>100").toBeGreaterThanOrEqual(2);
  }
});

test("live: реестр — группы, «Контекстов: 53», «записей ≥ контекстов», EShop и CreditBank на месте", async ({ page }) => {
  const key = readFileSync(keyFile, "utf8").trim();
  await page.addInitScript(
    ([base, k]) => {
      localStorage.setItem("bcApi.baseUrl", `${base}/bounded-contexts`);
      localStorage.setItem("bcApi.apiKey", k);
    },
    [apiBase, key],
  );
  await page.goto("");
  await expect(page.getByText("preview · live")).toBeVisible();
  // контур dtf-test чистый: данных нет, поэтому в E2E_CONTOUR=1 проверяем пустое состояние,
  // а не числа прода — иначе кейс краснел бы на «нет данных», что не дефект контура.
  if (process.env.E2E_CONTOUR === "1") {
    // пустой контур: строк групп в реестре быть не должно; текст пустого состояния
    // в текущем UI не фиксирован, поэтому проверяем факт пустоты, а не формулировку
    await expect(page.locator("tr[data-registry-project]")).toHaveCount(0, { timeout: 25000 });
    console.log("витрина контура: пустой реестр (0 групп) — ожидаемо");
    return;
  }
  // PR #110 (@LM b04c6e77): главное число витрины — КОНТЕКСТЫ, записи реестра вторичной строкой.
  // Оба числа задаются env: рост контекстов = забытая проба, рост записей = реальные данные/Deprecated.
  // PR #122 + зачистка пробы (@DO b8591958): реестр меняется, поэтому жёсткое число — только из env.
  // Без env печатаем факт и проверяем отношение «записей ≥ контекстов» + минимум контекстов.
  const expectActive = process.env.E2E_EXPECT_ACTIVE;
  const contextLine = page.getByText(/^Контекстов: \d+$/).first();
  await expect(contextLine).toBeVisible({ timeout: 25000 });
  const contexts = Number(/(\d+)/.exec(await contextLine.innerText())?.[1] ?? "0");
  if (expectActive) {
    expect(contexts, "контекстов").toBe(Number(expectActive));
  } else {
    expect(contexts, "контекстов (минимум)").toBeGreaterThanOrEqual(40);
  }
  const recordsLine = await page.getByText(/^записей: \d+/).first().innerText();
  const records = Number(/(\d+)/.exec(recordsLine)?.[1] ?? "0");
  console.log(`витрина: ${recordsLine} (контекстов ${contexts})`);
  expect(records, "записей реестра не меньше активных").toBeGreaterThanOrEqual(contexts);
  const bundle = await page.evaluate(() => {
    const s = Array.from(document.querySelectorAll("script[src]")).map((n) => n.getAttribute("src"));
    return s.find((u) => u && u.includes("assets/index-")) || "—";
  });
  console.log(`витрина: bundle=${bundle} в ${new Date().toISOString()}`);
  // шесть групп: пять продуктов/проектов + «Проект не указан»
  const groups = page.locator("tr[data-registry-project]");
  await expect(groups.first()).toBeVisible({ timeout: 25000 });
  const names = (await groups.allInnerTexts()).join(" | ");
  for (const expected of ["Chat", "CreditBank", "DTF", "EShop", "XDiary"]) {
    expect(names, "группы реестра").toContain(expected);
  }
  // EShop — конкретный факт, который ломался при pageSize без цикла по total
  await expect(page.getByText(/EShop\d+/)).toBeVisible();
  // детектор забытых проб (@LM b167cb98): повторный заход не должен менять число контекстов
  await page.reload();
  await expect(page.getByText(`Контекстов: ${contexts}`, { exact: true })).toBeVisible({
    timeout: 25000,
  });
});

test("live: на проде /metrics снаружи 404 (@AR 72d2c4c2 — телеметрия не публична)", async ({ request }) => {
  const origin = process.env.E2E_PROD_ORIGIN;
  test.skip(!origin, "нужен E2E_PROD_ORIGIN (например https://<прод-хост>)");
  const r = await request.get(`${origin.replace(/\/+$/, "")}/metrics`);
  expect(r.status(), "prod /metrics снаружи").toBe(404);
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
  await page.goto("");
  await page.getByRole("button", { name: "1. BC Canvas" }).click();
  // панель команд: ждём УСТОЯВШИЙСЯ вердикт пробы — read-only плашка ИЛИ активная кнопка записи
  const readOnly = page.getByText("read-only: шлюз принимает только GET");
  const save = page.getByRole("button", { name: /Сохранить черновик|Создать на сервере/ }).first();
  const writeVerdict = () => readOnly.isVisible().catch(() => false);
  await expect
    .poll(async () => (await writeVerdict()) || (await save.isEnabled()), { timeout: 15000 })
    .toBe(true);
});





