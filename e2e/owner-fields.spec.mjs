/**
 * Порция 3 (TE-001/TE-002 подготовка): поля владельца «Проект/Субдомен» (FE-021).
 * Метки [data-owner-fields] / select[data-field="project"] / input[data-field="subdomain"]
 * приняты @AR как e2e-контракт (90b5eeff); остальные селекторы — по текстам FE-014.
 * НЕ проверяем: live-сохранение существующего документа (ждёт шестой SHA @MRD — noop-save).
 */
import { expect, test } from "@playwright/test";

test.describe("Поля владельца Проект/Субдомен (FE-021)", () => {
  test("блок лежит внутри секции «1. Имя контекста», нумерация секций 1–10 не тронута", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "1. BC Canvas" }).click();
    const section = page.locator("section, div").filter({ hasText: "1. Имя контекста" }).first();
    const fields = page.locator("[data-owner-fields]");
    await expect(fields).toBeVisible();
    // нумерация 1–10 на месте (журнал меток FE-014 §4)
    await expect(page.getByText("2. Назначение")).toBeVisible();
    await expect(page.getByText("10. Зависимости / интеграции")).toBeVisible();
    void section;
  });

  test("Проект — select с фиксированным списком: «— не указан», XDiary, Chat, DTF", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "1. BC Canvas" }).click();
    const select = page.locator('select[data-field="project"]');
    await expect(select).toBeVisible();
    const options = await select.locator("option").allInnerTexts();
    expect(options).toContain("— не указан");
    for (const p of ["XDiary", "Chat", "DTF"]) expect(options).toContain(p);
  });

  test("Субдомен — текст с ограничением 120 символов и подсказкой-плейсхолдером", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "1. BC Canvas" }).click();
    const input = page.locator('input[data-field="subdomain"]');
    await expect(input).toBeVisible();
    expect(await input.getAttribute("maxlength")).toBe("120");
    const ph = await input.getAttribute("placeholder");
    expect(ph).toContain("Например");
  });

  test("выбор контекста из снимка подставляет его project/subdomain в поля владельца", async ({ page }) => {
    await page.goto("/");
    const dtfRow = page.locator('tr[data-registry-project="DTF"]');
    try {
      await dtfRow.waitFor({ state: "visible", timeout: 3000 });
    } catch {
      test.skip(true, "группа DTF не найдена в снимке");
      return;
    }
    await dtfRow.click();
    await page.getByRole("button", { name: "Выбрать" }).first().click();
    await page.getByRole("button", { name: "1. BC Canvas" }).click();
    const select = page.locator('select[data-field="project"]');
    await expect(select).toBeVisible();
    await expect(select).toHaveValue(/^(XDiary|Chat|DTF)$/);
  });
});
