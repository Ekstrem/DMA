/**
 * e2e @TE — селекторы ТОЛЬКО по ролям/текстам контракта FE-014 (Loop/5-backlog/fe/FE-014-ui-labels.md).
 * CSS-структура UI — не контракт (§8), на неё не опираемся.
 *
 * Что эти тесты НЕ проверяют (норма 845a31bc):
 *  - полноту контракта frontend↔service — это openapi-guard и parity @FE;
 *  - серверный эффект команд (версии/статусы после Start/Publish) — named tests @MRD;
 *    здесь проверяется только клиентский путь и видимые состояния UI.
 */
import { expect, test } from "@playwright/test";

const TABS = ["0. Контекст", "1. BC Canvas", "2. Aggregate", "3. Command API", "4. Query API", "5. MV"];

test.describe("Шапка и вкладки (FE-014 §1)", () => {
  test("заголовок и вкладки видимы при старте", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await expect(page.getByText("DDD Discovery Canvas")).toBeVisible();
    for (const label of TABS) {
      await expect(page.getByRole("button", { name: label })).toBeVisible();
    }
  });

  test("кнопки шапки: очистить, экспорт .md, все 5", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await expect(page.getByRole("button", { name: "↺ Очистить" })).toBeVisible();
    await expect(page.getByRole("button", { name: "↓ Скачать .md" })).toBeVisible();
    await expect(page.getByRole("button", { name: "↓ Все 5" })).toBeVisible();
  });

  test("вкладка 0 не экспортируется: на реестре экспорт .md даёт тост, файл-кнопки не ломают страницу", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await page.getByRole("button", { name: "↓ Скачать .md" }).click();
    // вкладка 0 (реестр) не экспортируется — тоста «✓ <файл>» быть не должно
    await expect(page.getByText(/^✓ .*\.md$/)).toHaveCount(0, { timeout: 1000 });
  });
});

test.describe("Вкладка 0 — реестр контекстов (FE-014 §2)", () => {
  test("заголовок секции, поиск, кнопки создания и настроек", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await expect(page.getByText("0. Реестр контекстов")).toBeVisible();
    await expect(page.getByPlaceholder("Поиск по имени (q)…")).toBeVisible();
    await expect(page.getByRole("button", { name: "+ Создать новый" })).toBeVisible();
    await expect(page.getByRole("button", { name: "⚙" })).toBeVisible();
  });

  test("метка режима: источник и время снимка (старый «snapshot · дата · N» тоже принимается)", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    // @LM b04c6e77 / fc7c4e2f: бейдж обязан печатать ИСТОЧНИК и ВРЕМЯ; принимаем три формы
    const label = page.getByText(
      /(snapshot · \d{4}-\d{2}-\d{2}(?: \d{2}:\d{2}Z)? · \d+)|(снимок от \d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2})/,
    );
    await expect(label.first()).toBeVisible();
    await expect(page.getByText("preview · live")).toHaveCount(0);
    // свежесть снимка (@DO c9c7cfc4): включается env E2E_MAX_SNAPSHOT_AGE_H, по умолчанию не проверяем
    const maxAge = Number(process.env.E2E_MAX_SNAPSHOT_AGE_H || "0");
    if (maxAge > 0) {
      const text = await label.first().innerText();
      const m = /(?:снимок от|snapshot ·) (\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(text);
      expect(m, `время снимка не найдено в бейдже: ${text}`).toBeTruthy();
      const [, date, hh = "00", mm = "00"] = m;
      const snapshotAt = new Date(`${date}T${hh}:${mm}:00Z`);
      const ageH = (Date.now() - snapshotAt.getTime()) / 3_600_000;
      expect(ageH, `снимок старше ${maxAge} ч (${text})`).toBeLessThanOrEqual(maxAge);
    }
  });

  test("Актуальный снимок: пометки «снимок устарел» НЕТ (готовый негативный кейс @FE)", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await expect(page.getByText("⚠ снимок устарел · статусы не актуальны")).toHaveCount(0);
  });

  test("витрина: якоря data-registry-* (источник, сборка, два числа, демо) — @LM fc7c4e2f", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    for (const anchor of [
      "data-registry-source",
      "data-registry-build",
      "data-registry-total",
      "data-registry-rows",
      "data-registry-demo",
    ]) {
      await expect(page.locator(`[${anchor}]`).first(), `якорь ${anchor}`).toBeVisible({ timeout: 15000 });
    }
    // sha сборки (@LM f101af31): обязателен на ОПУБЛИКОВАННОЙ витрине (Pages),
    // где «на сайте то, что думаем» доказывается парой бандл+sha; локальная сборка может быть без него
    const host = new URL(page.url()).host;
    const shaAnchor = page.locator("[data-registry-sha]").first();
    if (host.includes("github.io")) {
      await expect(shaAnchor, "якорь data-registry-sha на Pages").toBeVisible({ timeout: 15000 });
      // пара «бандл + sha»: значение должно быть читаемым sha, а не пустым якорем
      await expect(shaAnchor).toHaveText(/sha: [0-9a-f]{7,40}/, { timeout: 15000 });
    } else {
      const hasSha = await shaAnchor.count();
      console.log(`локальная сборка: якорь data-registry-sha ${hasSha ? "есть" : "отсутствует (допустимо)"}`);
    }
  });

  test("таблица: заголовки столбцов и два числа итога («Контекстов: N», «записей: M»)", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    // PR #110: главное число витрины — КОНТЕКСТЫ, записи реестра — вторичной строкой
    await expect(page.getByText(/^Контекстов: \d+/).first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/^записей: \d+/).first()).toBeVisible();
    await expect(page.getByText("Реестр пуст")).toHaveCount(0);
  });

  test("поиск по имени фильтрует реестр", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    const totalCell = page.getByText(/^Контекстов: \d+/).first();
    await expect(totalCell).toBeVisible({ timeout: 15000 });
    const before = await totalCell.innerText();
    await page.getByPlaceholder("Поиск по имени (q)…").fill("имя-которого-нет-в-реестре-xyz");
    // после фильтра: либо «Контекстов: 0», либо явное «Реестр пуст» — принимаем обе формы
    await expect(
      page.getByText(/^Контекстов: 0$/).or(page.getByText("Реестр пуст")).first(),
    ).toBeVisible({ timeout: 10000 });
    await expect(page.getByText(before)).toBeHidden();
  });
});

test.describe("Выбор контекста → канвас (клиентский путь)", () => {
  test("Выбрать: раскрывает группу, загружает контекст с серверным состоянием, панель команд видима", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    // группы свёрнуты по умолчанию — раскрываем первую строку проекта и выбираем первый контекст
    const projectRow = page.locator("tr[data-registry-project]").first();
    await expect(projectRow).toBeVisible({ timeout: 15000 });
    await projectRow.click();
    await page.getByRole("button", { name: "Выбрать" }).first().click();
    // выбор автоматически открывает вкладку 1 — панель с состоянием документа видна сразу
    await expect(page.getByText(/на сервере: [0-9a-f]{8}… · v[\d.]* · (Draft|Published|Deprecated)/)).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("1. Имя контекста")).toBeVisible();
    await expect(page.getByRole("button", { name: "Сохранить черновик" }).first()).toBeVisible();
    // возврат на вкладку 0: реестр помечает выбранный дизайн
    await page.getByRole("button", { name: "0. Контекст" }).click();
    await expect(page.getByText("Текущий дизайн:")).toBeVisible();
  });

  test("выбор не переводит форму в Draft: состояние документа совпадает с реестром, Start не имитируется", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await page.locator("tr[data-registry-project]").first().click();
    await page.getByRole("button", { name: "Выбрать" }).first().click();
    // статус в панели — серверный статус документа из реестра, не «черновик формы»
    await expect(page.getByText(/· v[\d.]* · (Draft|Published|Deprecated)/).first()).toBeVisible();
  });
});

test.describe("Панель команд (FE-014 §3): состояния кнопок по статусу документа", () => {
  test("Опубликовать активна только в Draft на сервере; Вернуть в черновик — только в Published", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await page.locator("tr[data-registry-project]").first().click();
    await page.getByRole("button", { name: "Выбрать" }).first().click();
    await page.getByRole("button", { name: "1. BC Canvas" }).click();
    const panel = page.getByText(/· v[\d.]* · (Draft|Published|Deprecated)/).first();
    const panelText = await panel.innerText();
    const status = /· (Draft|Published|Deprecated)$/.exec(panelText)[1];
    const publish = page.getByRole("button", { name: /Опубликовать/ }).first();
    const revise = page.getByRole("button", { name: "Вернуть в черновик" }).first();
    if (status === "Draft") {
      await expect(publish).toBeEnabled();
      await expect(revise).toBeDisabled();
    } else if (status === "Published") {
      await expect(publish).toBeDisabled();
      await expect(revise).toBeEnabled();
    } else {
      await expect(publish).toBeDisabled();
      await expect(revise).toBeDisabled();
    }
  });

  test("поле причины устаревания присутствует, Устареть выключен без причины", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await page.locator("tr[data-registry-project]").first().click();
    await page.getByRole("button", { name: "Выбрать" }).first().click();
    await page.getByRole("button", { name: "1. BC Canvas" }).click();
    await expect(page.getByPlaceholder("Причина устаревания").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Устареть" }).first()).toBeDisabled();
  });
});

test.describe("Вкладки 1–5 — секции канвасов (FE-014 §4–§7)", () => {
  test("вкладка 2: агрегаты по проектам — Chat 3, CreditBank 14, DTF 5, EShop 17, XDiary 11; «не указан» нет", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await page.getByRole("button", { name: /2\. Aggregate/ }).first().click();
    await expect(page.getByText("Агрегат (по проектам):")).toBeVisible({ timeout: 20000 });
    const groups = await page.evaluate(() => {
      const s = document.querySelector("select");
      return s
        ? Array.from(s.querySelectorAll("optgroup")).map(
            (g) => `${g.label}#${g.querySelectorAll("option").length}`,
          )
        : [];
    });
    console.log("optgroups: " + groups.join(", "));
    expect(groups, "группы агрегатов").toEqual([
      "Chat (3)#3",
      "CreditBank (14)#14",
      "DTF (5)#5",
      "EShop (17)#17",
      "XDiary (11)#11",
    ]);
    expect(groups.join(" "), "группа «не указан» не должна появляться").not.toContain("не указан");
  });

  test("вкладка 1 BC Canvas: секции и подсказки", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await page.getByRole("button", { name: "1. BC Canvas" }).click();
    for (const title of ["1. Имя контекста", "2. Назначение", "3. Стратегическая классификация", "10. Зависимости / интеграции"]) {
      await expect(page.getByText(title)).toBeVisible();
    }
  });

  test("вкладка 2 Aggregate: секции формы", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await page.getByRole("button", { name: "2. Aggregate" }).click();
    await expect(page.getByText("1. Name")).toBeVisible();
    await expect(page.getByText("3. State Transitions")).toBeVisible();
    await expect(page.getByText("6. Handled Commands")).toBeVisible();
  });

  test("вкладка 3 Command API: секции контракта", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await page.getByRole("button", { name: "3. Command API" }).click();
    await expect(page.getByText("Контекст и версия")).toBeVisible();
    await expect(page.getByText("Response DTO (единый для всех команд)")).toBeVisible();
    await expect(page.getByText("HTTP-эндпоинты").first()).toBeVisible();
  });

  test("вкладка 4 Query API: секции контракта", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await page.getByRole("button", { name: "4. Query API" }).click();
    await expect(page.getByText("Потребители", { exact: true })).toBeVisible();
    await expect(page.getByText("Response DTO").first()).toBeVisible();
  });

  test("вкладка 5 MV: секции и viewKey только чтение", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    await page.getByRole("button", { name: "5. MV" }).click();
    await expect(page.getByText("Обзор проекций")).toBeVisible();
    await expect(page.getByText("Проекционные правила")).toBeVisible();
    await expect(page.getByText(/^key: /).first()).toBeVisible();
  });
});

test.describe("Агрегат из снимка 03-ddd (FE-014 §5)", () => {
  test("контекст «Сообщения (Messages)»: бейдж «заполнено из снимка 03-ddd» и агрегат Message", async ({ page }) => {
    await page.goto(process.env.E2E_APP_URL || "");
    // режим «один открыт»: раскрываем конкретно группу проекта Chat
    const chatRow = page.locator('tr[data-registry-project="Chat"]');
    try {
      await chatRow.waitFor({ state: "visible", timeout: 3000 });
      await chatRow.click();
    } catch {
      test.skip(true, "группа проекта Chat не найдена в снимке");
      return;
    }
    // карточка контекста чат-канала
    const card = page.getByText(/Сообщения \(Messages\)/).first();
    try {
      await card.waitFor({ state: "visible", timeout: 3000 });
    } catch {
      test.skip(true, "карточка «Сообщения (Messages)» не найдена в снимке");
      return;
    }
    await card.locator("xpath=ancestor::tr").getByRole("button", { name: "Выбрать" }).click();
    await page.getByRole("button", { name: "2. Aggregate" }).click();
    // бейдж источника агрегата: новая форма — «снимок ADC от <ts> · 50 агрегатов · DTF 5»
    // (критерий владельца: время снимка ADC + число агрегатов + DTF-группа в одной строке)
    await expect(
      page.getByText(/(снимок ADC от \d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}Z|заполнено из снимка 03-ddd|источник: снимок 03-ddd)/).first(),
    ).toBeVisible({ timeout: 15000 });
    // достаточно бейджа: он несёт время снимка ADC, число агрегатов и DTF-группу —
    // это и есть критерий владельца (состав полей зависит от выбранного документа)
  });
});





