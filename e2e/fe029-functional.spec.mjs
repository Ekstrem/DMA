import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const origin = new URL(process.env.E2E_FUNCTIONAL_URL).origin;
const bccId = process.env.E2E_FUNCTIONAL_BCC_ID;
const detail = (kind, id) => `/api/v1/${{
  bcc: "bounded-contexts", adc: "aggregate-designs", cmd: "command-apis",
  qry: "query-apis", mv: "materialized-views",
}[kind]}/${id}`;

async function openFunctional(page) {
  const unexpected = [];
  const traffic = [];
  await page.context().route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { unexpected.push(url.origin); return route.abort("blockedbyclient"); }
    return route.continue(); // no API fulfill/mocks: @DO forwards same-origin /api/v1 to real test services
  });
  await page.context().routeWebSocket("**/*", async (route) => {
    unexpected.push("websocket"); // this test entry has no WebSocket dependency
    await route.close();
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.origin === origin && url.pathname.startsWith("/api/v1/")) {
      traffic.push({ method: response.request().method(), path: url.pathname, status: response.status() });
    }
  });
  await page.goto("");
  await expect(page.locator('[data-functional-e2e="dtf-test"]')).toBeVisible();
  await expect(page.locator('[data-dma-mode="live"]')).toBeVisible();
  await expect(page.locator("[data-build-sha]")).toHaveAttribute("data-build-sha", process.env.E2E_FUNCTIONAL_BUILD_SHA);
  await expect(page.getByRole("button", { name: "Войти" })).toHaveCount(0);
  expect(unexpected).toHaveLength(0);
  return { traffic, unexpected };
}

async function selectBcc(page, name, id) {
  await page.getByRole("textbox", { name: "Поиск контекста" }).fill(name);
  const card = page.locator(`[data-bcc-id="${id}"]`);
  await expect(card).toBeVisible();
  const response = page.waitForResponse((result) => {
    const url = new URL(result.url());
    return url.origin === origin && url.pathname === detail("bcc", id)
      && result.request().method() === "GET" && result.status() === 200;
  });
  await card.click();
  await response;
  await expect(page.locator(`[data-live-document="${id}"]`)).toBeVisible();
}

test("functional: test-only entry reads exact BCC from REAL dev API with zero background POST", async ({ page }) => {
  const { traffic, unexpected } = await openFunctional(page);
  await selectBcc(page, process.env.E2E_FUNCTIONAL_BCC_NAME, bccId);
  const doc = page.locator(`[data-live-document="${bccId}"]`);
  await expect(doc).toHaveAttribute("data-revision", /^\d+$/);
  expect(traffic).toContainEqual({ method: "GET", path: detail("bcc", bccId), status: 200 });
  expect(traffic.filter(({ method }) => method === "POST")).toHaveLength(0);
  expect(unexpected).toHaveLength(0);
});

test("functional: exact direct refs of all five kinds, without inventing API linkage", async ({ page }) => {
  test.skip(!process.env.E2E_FUNCTIONAL_REFS_FILE, "NOT_TESTED: @DO full trusted dev refs not provided");
  const refs = JSON.parse(await readFile(process.env.E2E_FUNCTIONAL_REFS_FILE, "utf8"));
  const { traffic, unexpected } = await openFunctional(page);
  await selectBcc(page, process.env.E2E_FUNCTIONAL_BCC_NAME, bccId);
  for (const kind of ["bcc", "adc", "mv", "cmd", "qry"]) {
    const ref = refs[kind];
    if (!ref?.documentId || !ref.designId || !Number.isInteger(ref.revision)) {
      throw new Error(`NOT_TESTED: missing exact ${kind} dev reference`);
    }
    if (kind === "cmd" || kind === "qry") {
      await page.getByRole("button", { name: /к реестру/i }).click();
      await page.locator(`[data-section="${kind}"]`).click();
      await page.getByRole("textbox", { name: "Поиск API" }).fill(ref.documentId);
      await page.locator(`[data-api-id="${ref.documentId}"]`).click();
    } else if (kind !== "bcc") {
      await page.locator(`[data-live-tab="${kind}"]`).click();
      const doc = page.locator(`[data-live-document="${ref.documentId}"]`);
      const select = page.getByRole("combobox", { name: "Выбрать документ" });
      await expect.poll(async () => await doc.isVisible() || await select.isVisible()).toBe(true);
      if (!(await doc.isVisible())) await select.selectOption(ref.documentId);
    }
    const doc = page.locator(`[data-live-document="${ref.documentId}"]`);
    await expect(doc).toHaveAttribute("data-design-id", ref.designId);
    await expect(doc).toHaveAttribute("data-revision", String(ref.revision));
    if (ref.apiVersion) await expect(doc).toHaveAttribute("data-api-version", ref.apiVersion);
    expect(traffic).toContainEqual({ method: "GET", path: detail(kind, ref.documentId), status: 200 });
  }
  expect(traffic.filter(({ method }) => method === "POST")).toHaveLength(0);
  expect(unexpected).toHaveLength(0);
});

test("functional: one authorized disposable BCC Save then exact GET and reload", async ({ page }) => {
  test.skip(process.env.E2E_FUNCTIONAL_WRITE !== "1", "NOT_TESTED: @DO did not authorize dev writer fixture");
  const required = ["E2E_FUNCTIONAL_DRAFT_ID", "E2E_FUNCTIONAL_DRAFT_NAME", "E2E_FUNCTIONAL_RUN_ID"];
  const missing = required.filter((name) => !process.env[name]);
  if (missing.length) throw new Error(`NOT_TESTED: missing disposable dev writer fixture: ${missing.join(", ")}`);
  const { traffic, unexpected } = await openFunctional(page);
  const id = process.env.E2E_FUNCTIONAL_DRAFT_ID;
  const path = detail("bcc", id);
  await selectBcc(page, process.env.E2E_FUNCTIONAL_DRAFT_NAME, id);
  const doc = page.locator(`[data-live-document="${id}"]`);
  const before = Number(await doc.getAttribute("data-revision"));
  const purpose = `TE-012 functional ${process.env.E2E_FUNCTIONAL_RUN_ID}`;
  const attempts = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.origin === origin && url.pathname === `${path}/draft` && request.method() === "POST") {
      const body = request.postDataJSON();
      attempts.push({ revision: body?.expectedRevision,
        hasHash: /^[a-f0-9]{64}$/.test(body?.expectedSourceFieldsHash ?? "") });
    }
  });
  await page.locator('[data-live-form="bcc"] [data-live-field="purpose"]').fill(purpose);
  await page.locator('[data-action="save"]').click(); // ONCE: never retry on unknown outcome
  await expect(doc).toHaveAttribute("data-revision", String(before + 1));
  expect(attempts).toEqual([{ revision: before, hasHash: true }]);
  const postIndex = traffic.findIndex((call) => call.method === "POST");
  expect(postIndex).toBeGreaterThanOrEqual(0);
  expect(traffic[postIndex]).toEqual({ method: "POST", path: `${path}/draft`, status: 200 });
  expect(traffic.slice(postIndex + 1)).toContainEqual({ method: "GET", path, status: 200 });
  const beforeReload = traffic.length;
  await page.reload();
  await selectBcc(page, process.env.E2E_FUNCTIONAL_DRAFT_NAME, id);
  await expect(page.locator(`[data-live-document="${id}"]`)).toHaveAttribute("data-revision", String(before + 1));
  await expect(page.locator('[data-live-form="bcc"] [data-live-field="purpose"]')).toHaveValue(purpose);
  expect(traffic.slice(beforeReload)).toContainEqual({ method: "GET", path, status: 200 });
  expect(attempts).toHaveLength(1);
  expect(unexpected).toHaveLength(0);
});
