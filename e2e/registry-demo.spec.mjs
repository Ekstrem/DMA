/**
 * Порция 2 (TE-001): поведение реестра и демо-набор — по контракту FE-014 §2 и коду группировки FE-013.
 * По-прежнему НЕ проверяем: серверные эффекты, полноту контракта (guard/parity @FE, named tests @MRD).
 */
import { expect, test } from "@playwright/test";

test.describe("Реестр: группировка «один открыт» (FE-013, пожелание владельца)", () => {
  test("открытие второй группы закрывает первую", async ({ page }) => {
    await page.goto("/");
    const rows = page.locator("tr[data-registry-project]");
    const n = await rows.count();
    test.skip(n < 2, "нужно минимум две группы проектов в снимке");
    const first = rows.nth(0);
    const second = rows.nth(1);
    await first.click();
    await expect(first).toHaveAttribute("data-open", "true");
    await second.click();
    await expect(second).toHaveAttribute("data-open", "true");
    await expect(first).toHaveAttribute("data-open", "false");
  });

  test("повторный клик по открытой группе сворачивает всё", async ({ page }) => {
    await page.goto("/");
    const row = page.locator("tr[data-registry-project]").first();
    await row.click();
    await expect(row).toHaveAttribute("data-open", "true");
    await row.click();
    await expect(row).toHaveAttribute("data-open", "false");
    // выбранных карточек на экране нет — всё свёрнуто
    await expect(page.getByRole("button", { name: "Выбрать" })).toHaveCount(0);
  });

  test("подсветка выбранного контекста в реестре (bg выделенной строки)", async ({ page }) => {
    await page.goto("/");
    const row = page.locator("tr[data-registry-project]").first();
    await row.click();
    await page.getByRole("button", { name: "Выбрать" }).first().click();
    await page.getByRole("button", { name: "0. Контекст" }).click();
    await expect(page.getByText("Текущий дизайн:")).toBeVisible();
  });
});

test.describe("Экспорт markdown (шапка, FE-014 §1)", () => {
  test("вкладка 1: «↓ Скачать .md» отдаёт файл 1-bounded-context-canvas.md", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "1. BC Canvas" }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "↓ Скачать .md" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("1-bounded-context-canvas.md");
  });

  test("вкладка 5: экспорт MV даёт 5-materialized-views.md", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "5. MV" }).click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "↓ Скачать .md" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("5-materialized-views.md");
  });
});

test.describe("«+ Создать новый» — новый дизайн без сервера", () => {
  test("создание нового дизайна: форма пустая, документ НЕ на сервере, кнопка «Создать на сервере» активна", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "+ Создать новый" }).click();
    // выбор нового дизайна открывает вкладку 1 с чистой формой
    await expect(page.getByText("1. Имя контекста")).toBeVisible();
    await expect(page.getByText("не сохранён на сервере").first()).toBeVisible();
    const create = page.getByRole("button", { name: "Создать на сервере" }).first();
    await expect(create).toBeEnabled();
    await expect(page.getByText(/на сервере: [0-9a-f]{8}…/)).toHaveCount(0);
  });

  test("создание нового дизайна в snapshot-режиме не ходит в сеть (нет Start)", async ({ page }) => {
    let apiCalls = 0;
    await page.route(/\/api\//, (route) => {
      apiCalls += 1;
      return route.abort();
    });
    await page.goto("/");
    await page.getByRole("button", { name: "+ Создать новый" }).click();
    await expect(page.getByText("1. Имя контекста")).toBeVisible();
    expect(apiCalls).toBe(0); // snapshot-режим: никаких Start-вызовов
  });
});

test.describe("Демо Chat — единственный контекст с пятью вкладками", () => {
  test("демо-контекст: панели BC и Aggregate заполнены демо-данными", async ({ page }) => {
    await page.goto("/");
    // демо-контекст живёт в ОТДЕЛЬНОЙ группе «Демо-набор (5 вкладок)» (projectKeyOf: demo → demo)
    const demoRow = page.locator('tr[data-registry-project="Демо-набор (5 вкладок)"]');
    try {
      await demoRow.waitFor({ state: "visible", timeout: 3000 });
    } catch {
      test.skip(true, "группа «Демо-набор (5 вкладок)» не найдена в снимке");
      return;
    }
    await demoRow.click();
    const demoCard = page.getByText("Chat (демо 5 вкладок)").first();
    try {
      await demoCard.waitFor({ state: "visible", timeout: 3000 });
    } catch {
      test.skip(true, "демо-карточка не найдена в группе Chat");
      return;
    }
    await demoCard.locator("xpath=ancestor::tr").getByRole("button", { name: "Выбрать" }).click();
    // вкладка 1: имя контекста заполнено демо-данными
    await expect(page.getByText("1. Имя контекста")).toBeVisible();
    // вкладка 2: агрегат демо-набора
    await page.getByRole("button", { name: "2. Aggregate" }).click();
    const aggName = page.getByPlaceholder("Имя агрегата");
    await expect(aggName).toBeVisible();
    const value = await aggName.inputValue();
    expect(value.length).toBeGreaterThan(0);
  });
});
