/**
 * Негативный контроль теста метки «снимок устарел» (норма 0797b6f5/612d036a):
 * E2E_NEGATIVE=1 — прогон против сборки, в данные которой подложен флаг stale
 * (см. run-negative.ps1): метка ОБЯЗАНА появиться — тест краснеет на сборке без флага
 * и зеленеет на сборке с флагом. Без E2E_NEGATIVE — базовый кейс «метки нет» в snapshot.spec.mjs.
 */
import { expect, test } from "@playwright/test";

const negative = process.env.E2E_NEGATIVE === "1";

test(`негативный контроль: метка «снимок устарел» ${negative ? "ПОЯВЛЯЕТСЯ на дефектных данных" : "отсутствует на актуальных данных"}`, async ({ page }) => {
  await page.goto("/");
  const marker = page.getByText("⚠ снимок устарел · статусы не актуальны");
  if (negative) {
    await expect(marker).toBeVisible();
  } else {
    await expect(marker).toHaveCount(0);
  }
});
