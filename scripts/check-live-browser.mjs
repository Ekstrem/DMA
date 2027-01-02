// Author-side, fully intercepted browser regression. Deliberately cannot target a deployed site.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { build } from "vite";
import { createTestIdp } from "../src/__tests__/oidc-fixture.js";
import { canonicalJson } from "../src/lib/command-engine.js";

const portal = "https://portal.test";
const api = "https://registry.test";
const issuer = "https://idp.test";
const config = {
  VITE_DMA_ENVIRONMENT: "dtf-test", VITE_DMA_TEST_PORTAL_ORIGIN: portal,
  VITE_BUILD_SHA: "1111111", VITE_DMA_LIVE_API_ORIGIN: api, VITE_OIDC_CLIENT_ID: "dma",
  VITE_OIDC_ISSUER: issuer, VITE_OIDC_SCOPE: "profile", VITE_OIDC_WRITE_SCOPE: "artifacts.write",
};
// No dev-only hook in the application. Exercise the normal production entry and PKCE callback.
const { output } = await build({
  logLevel: "error", envFile: false, build: { write: false },
  define: Object.fromEntries(Object.entries(config).map(([k, v]) => [`import.meta.env.${k}`, JSON.stringify(v)])),
});
const assets = new Map(output.map((chunk) => [`/DMA/${chunk.fileName}`, chunk.code ?? chunk.source]));
const js = output.filter((chunk) => chunk.type === "chunk").map((chunk) => chunk.code).join("");
assert.doesNotMatch(js, /bcApi\.apiKey|X-Gravitee-Api-Key|write-support|test-access-token|SyntheticContext|Chat \(демо 5 вкладок\)/);
const idp = createTestIdp({ issuer });
const paths = ["bounded-contexts", "aggregate-designs", "command-apis", "query-apis", "materialized-views"];
const ids = ["id", "aggregateDesignId", "commandApiId", "queryApiId", "materializedViewId"];
const meta = { status: "Draft", modelEdition: "1.0", revision: 1, sourceFieldsHash: "a".repeat(64), contentHash: "b".repeat(64) };
const project = "DTF";
const fixtureId = (i) => `f0000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
const contextName = "SyntheticContext";
const view = (tableName) => ({
  viewKey: tableName, tableName, type: "Основная", queryApi: "GET /api/v1/test", readModelClass: "Record",
  columns: [], projections: [], indexes: [],
});
function documents() {
  return [
    { name: contextName, role: "Gateway", classification: "Core", purpose: "Initial", subdomain: "Model",
      inbound: [{ who: "UI", what: "Read", format: "JSON" }], outbound: [], relationships: [], decisions: [], assumptions: [],
      language: [{ term: "Test", definition: "Local" }] },
    { name: "Reaction", aggregateKey: "reaction", createdWhen: "Start", description: "Initial", valueObjects: [], commands: [], events: [], policies: [], states: [], invariants: [], transitions: [] },
    { contextName, apiVersion: "1.0.0", uriName: "write", noEndpointsReason: "Events only", endpoints: [], requestDtos: [], busEvents: [], responseDto: { aggregateId: "Guid", version: "long", result: "Success", reasons: "string[]", isSuccess: true } },
    { contextName, apiVersion: "2.0.0", uriName: "read", noEndpointsReason: "No reads", endpoints: [], responseDtos: [], consumers: [] },
    { contextName, views: [view("current_rows"), view("history_rows")] },
  ].map((fields, i) => ({ ...meta, [ids[i]]: fixtureId(i), designId: i ? fixtureId(i + 10) : fixtureId(i),
    sourceFields: { project, ...(i === 1 || i === 4 ? { producerServiceDesignId: fixtureId(0) } : {}) }, ...fields }));
}
const headers = { "access-control-allow-origin": portal, "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "authorization,content-type" };
const browser = await chromium.launch({ channel: process.env.DMA_BROWSER || (process.platform === "win32" ? "msedge" : undefined), headless: true });
let passed = 0;
async function scenario(label, run, author = true) {
  const context = await browser.newContext({ serviceWorkers: "block" });
  const page = await context.newPage();
  page.setDefaultTimeout(7_000);
  const docs = documents();
  const state = { docs, writes: [], reads: [], traffic: [], fail: null, broken: false };
  const errors = [];
  let challenge;
  let nonce;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (dialog) => state.decline ? dialog.dismiss() : dialog.accept());
  await context.route("**/*", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const respond = (json, status = 200) => route.fulfill({ json, status, headers });
    try {
      if (url.origin === portal) {
        if (url.pathname === "/favicon.ico") return route.fulfill({ status: 204 });
        const path = url.pathname === "/DMA/" ? "/DMA/index.html" : url.pathname;
        assert(assets.has(path), `Unexpected asset: ${path}`);
        return route.fulfill({ body: assets.get(path), contentType: { html: "text/html; charset=utf-8", css: "text/css", js: "application/javascript", png: "image/png" }[path.split(".").pop()] });
      }
      assert([issuer, api].includes(url.origin), "Unexpected origin");
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      if (url.origin === issuer) {
        if (url.pathname === "/.well-known/openid-configuration") return respond(idp.discovery);
        if (url.pathname === "/jwks") return respond(idp.jwks);
        if (url.pathname === "/authorize") {
          const q = url.searchParams;
          assert.equal(q.get("redirect_uri"), `${portal}/DMA/`);
          assert.equal(q.get("code_challenge_method"), "S256");
          challenge = q.get("code_challenge"); nonce = q.get("nonce");
          const callback = `${portal}/DMA/?code=test-code&state=${q.get("state")}`;
          // A browser navigation, not a Playwright route redirect (which bypasses the next route).
          return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(callback)})</script>` });
        }
        assert.equal(url.pathname, "/token");
        const body = new URLSearchParams(req.postData());
        assert.equal(createHash("sha256").update(body.get("code_verifier")).digest("base64url"), challenge);
        return respond(idp.tokens({ nonce, scope: author ? "openid profile artifacts.write" : "openid profile" }));
      }
      assert.equal(req.headers().authorization, "Bearer test-access-token");
      assert(!req.headers()["x-gravitee-api-key"]);
      const [, prefix, version, collection, id, action] = url.pathname.split("/");
      const i = paths.indexOf(collection);
      assert(prefix === "api" && version === "v1" && i !== -1);
      const doc = docs[i];
      state.traffic.push(`${req.method()} ${url.pathname}`);
      if (req.method() === "GET") {
        state.reads.push(url.pathname);
        if (state.fail === i) return respond({}, 403);
        const extra = i === 0 ? state.other : i === 1 ? state.otherAggregate : null;
        const rows = [extra, doc].filter(Boolean);
        if (id) {
          const detail = rows.find((row) => row[ids[i]] === id);
          assert(detail);
          if (state.hold && i === 4) {
            state.hold.started();
            await state.hold.released;
          }
          return respond(detail);
        }
        const q = url.searchParams.get("q");
        const items = rows.filter((row) => !q || row.name.includes(q)).map((row) => ({
          [ids[i]]: row[ids[i]], designId: row.designId, apiVersion: row.apiVersion, name: row.name,
          contextName: row.contextName, project, revision: row.revision, modelEdition: row.modelEdition, status: row.status,
        }));
        const number = Number(url.searchParams.get("page"));
        return respond({ items: items.slice(number - 1, number), page: number, pageSize: 1, total: items.length });
      }
      assert.equal(req.method(), "POST");
      assert(author, "Unexpected write as reader");
      state.writes.push(url.pathname);
      const { expectedRevision, expectedSourceFieldsHash, ...payload } = req.postDataJSON();
      if (!id) {
        assert(payload.designId && !expectedRevision);
        if (i === 1 || i === 4) {
          assert.equal(payload.sourceFields.producerServiceDesignId, docs[0].designId);
          assert.notEqual(payload.designId, docs[0].designId);
        } else assert(!payload.sourceFields.producerServiceDesignId);
        assert.equal(payload.sourceFields.project, project);
        if (i === 4) for (const row of payload.views) row.viewKey = row.tableName;
        docs[i] = { ...meta, ...payload, [ids[i]]: i ? randomUUID() : payload.designId };
      } else {
        assert.equal(id, doc[ids[i]]);
        assert.equal(expectedRevision, doc.revision);
        if (action === "draft") {
          assert.equal(expectedSourceFieldsHash, doc.sourceFieldsHash);
          if (state.rejectSave) {
            // A concurrent edit can land AFTER the successful preflight GET.
            if (state.rejectSave === 409) {
              Object.assign(doc, { [fields[i]]: "OtherAuthor", revision: 2, modelEdition: "1.1" });
            }
            return respond({ message: "InternalErrorNotForDisplay" }, state.rejectSave);
          }
          Object.assign(doc, payload, { revision: doc.revision + 1, modelEdition: `1.${doc.revision}` });
        } else {
          doc.status = { publish: "Published", revise: "Draft", deprecate: "Deprecated" }[action];
          assert(doc.status);
        }
      }
      const next = docs[i];
      if (state.broken) return respond({}, 502);
      return respond({ [i ? ids[i] : "aggregateId"]: next[ids[i]], designId: next.designId, apiVersion: next.apiVersion,
        aggregateKey: next.aggregateKey, revision: next.revision, modelEdition: next.modelEdition, status: next.status,
        sourceFieldsHash: next.sourceFieldsHash, result: "Success", isSuccess: true, reasons: [] });
    } catch (error) {
      errors.push(error.message);
      return route.abort();
    }
  });
  try {
    await page.goto(`${portal}/DMA/`);
    await page.getByRole("button", { name: "Войти" }).click();
    await page.locator("[data-registry-mode=live]").waitFor();
    assert.equal(page.url(), `${portal}/DMA/`);
    assert.equal(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]).includes("test-access-token")), false);
    await run(page, state);
    assert.deepEqual(errors, []);
    console.log(`PASS ${label}: GET=${state.reads.length}, business POST=${state.writes.length}`);
    passed++;
  } catch (error) {
    console.error(label, errors, (await page.locator('[role="alert"]').allTextContents()).slice(0, 3));
    throw error;
  } finally { await context.close(); }
}

const kinds = ["bcc", "adc", "cmd", "qry", "mv"];
const fields = ["purpose", "description", "contextName", "contextName", "contextName"];
const draftField = (page, i) => page.locator(`[data-live-form="${kinds[i]}"] [data-live-field="${fields[i]}"]`);
const detailPath = (i) => `/api/v1/${paths[i]}/${fixtureId(i)}`;
const tab = (page, kind) => page.locator(`[data-live-tab="${kind}"]`).click();
const action = (page, op) => page.locator(`[data-action="${op}"]`).click();
const doc = (page, i) => page.locator(`[data-live-document="${fixtureId(i)}"]`);
async function open(page) {
  await page.getByRole("textbox", { name: "Поиск контекста" }).fill(contextName);
  await page.locator(`[data-bcc-id="${fixtureId(0)}"]`).click();
  await doc(page, 0).waitFor();
}
async function standalone(page, kind, i) {
  await page.locator(`[data-section="${kind}"]`).click();
  await page.locator(`[data-registry-project="${project}"]`).click();
  await page.locator(`[data-api-id="${fixtureId(i)}"]`).click();
  await doc(page, i).waitFor();
}
async function openDraft(page, i) {
  if (i === 2 || i === 3) {
    await page.locator(`[data-section="${kinds[i]}"]`).click();
    // The name itself may have been edited; always reselect by immutable ID.
    await page.getByRole("textbox", { name: "Поиск API" }).fill(fixtureId(i));
    await page.locator(`[data-api-id="${fixtureId(i)}"]`).click();
  } else {
    await open(page);
    if (i !== 0) await tab(page, kinds[i]);
  }
  await doc(page, i).waitFor();
}
function assertSaveSequence(state, start, i, success) {
  const path = detailPath(i);
  const calls = state.traffic.slice(start).filter((entry) => entry === `GET ${path}` || entry.startsWith("POST "));
  assert.deepEqual(calls, [`GET ${path}`, `POST ${path}/draft`, ...(success ? [`GET ${path}`] : [])]);
}
try {
  await scenario("OIDC, read-only, five tabs, independent API identities", async (page, state) => {
    await open(page);
    assert.equal(await page.locator("[data-live-tab]").count(), 5);
    for (const [kind, i] of [["adc", 1], ["mv", 4]]) {
      await tab(page, kind); await doc(page, i).waitFor();
      assert.equal(await page.locator("[data-action]").count(), 0);
    }
    for (const table of ["current_rows", "history_rows"]) await page.getByRole("cell", { name: table }).waitFor();
    for (const kind of ["cmd", "qry"]) {
      await tab(page, kind);
      await page.getByText(/связь.*не подтверждена/i).first().waitFor();
      assert.equal(await page.locator("[data-live-document]").count(), 0);
    }
    for (const [kind, i] of [["cmd", 2], ["qry", 3]]) {
      await page.getByText("← К реестру").click(); await standalone(page, kind, i);
      assert.equal(await doc(page, i).getAttribute("data-api-version"), state.docs[i].apiVersion);
      assert.equal(await page.locator("[data-action]").count(), 0);
    }
    assert.equal(state.writes.length, 0);
    await page.getByText("Выйти", { exact: true }).click();
    await page.getByText("Войти", { exact: true }).waitFor();
  }, false);
  await scenario("fresh reads without a rebuild, missing vs denied, re-login", async (page, state) => {
    state.docs[2] = null;
    state.fail = 4;
    await open(page);
    await tab(page, "cmd"); await page.getByText(/нет связанного документа/).waitFor();
    await tab(page, "mv"); await page.getByText(/Нет доступа/).waitFor();
    state.fail = null;
    state.docs[0].purpose = "New publication";
    await page.getByText("Повторить чтение").click();
    await doc(page, 4).waitFor();
    await tab(page, "bcc");
    assert.equal(await draftField(page, 0).inputValue(), "Initial");
    await page.getByText("Обновить", { exact: true }).click();
    await doc(page, 0).waitFor();
    assert.equal(await draftField(page, 0).inputValue(), "New publication");
    await tab(page, "mv"); await doc(page, 4).waitFor();
    await page.reload(); await page.locator("[data-registry-mode=live]").waitFor();
    assert.equal(state.writes.length, 0);
  });
  await scenario("refresh one of two aggregates without dropping adjacent drafts on error or retry", async (page, state) => {
    state.otherAggregate = { ...state.docs[1], designId: fixtureId(43), aggregateDesignId: fixtureId(42), aggregateKey: "sibling" };
    await open(page);
    await draftField(page, 0).fill("Local context");
    await tab(page, "mv");
    await draftField(page, 4).fill("LocalView");
    await tab(page, "adc");
    const select = page.getByRole("combobox", { name: "Выбрать документ" });
    await select.selectOption(fixtureId(1));
    await draftField(page, 1).fill("Unsaved description");
    const start = state.traffic.length;
    const refresh = page.getByRole("button", { name: "Обновить вкладку" });
    state.decline = true;
    await refresh.click();
    assert.equal(state.traffic.length, start);
    state.decline = false;
    state.fail = 1;
    await refresh.click();
    await doc(page, 1).getByText(/Обновление не выполнено/).waitFor();
    assert.equal(await draftField(page, 1).inputValue(), "Unsaved description");
    assert(await page.locator('[data-action="save"]').isDisabled());
    state.fail = null;
    Object.assign(state.docs[1], { revision: 2, description: "Updated by colleague", modelEdition: "1.1" });
    await page.getByText("Перечитать данные").click();
    await page.locator(`[data-live-document="${fixtureId(1)}"][data-revision="2"]`).waitFor();
    assert.equal(await select.inputValue(), fixtureId(1));
    assert.equal(await draftField(page, 1).inputValue(), "Updated by colleague");
    assert.deepEqual(state.traffic.slice(start), [`GET ${detailPath(1)}`, `GET ${detailPath(1)}`]);
    await tab(page, "bcc");
    assert.equal(await draftField(page, 0).inputValue(), "Local context");
    await refresh.click();
    await page.locator(`[data-live-document="${fixtureId(0)}"][aria-busy="false"]`).waitFor();
    assert.equal(await draftField(page, 0).inputValue(), "Initial");
    await tab(page, "mv");
    assert.equal(await draftField(page, 4).inputValue(), "LocalView");
    assert(await page.locator('[data-action="save"]').isEnabled());
    assert.equal(state.writes.length, 0);
  });
  await scenario("all five editors: Save, CAS, exact read-back and reload", async (page, state) => {
    for (const [i, kind] of kinds.entries()) {
      await openDraft(page, i);
      const field = draftField(page, i);
      const value = `Modified${kind}`;
      const start = state.traffic.length;
      await field.fill(value);
      await action(page, "save");
      await page.locator(`[data-live-document="${fixtureId(i)}"][data-revision="2"]`).waitFor();
      assertSaveSequence(state, start, i, true);
      assert.equal(await field.inputValue(), value);
      const beforeReload = state.traffic.length;
      await page.reload();
      await page.locator("[data-registry-mode=live]").waitFor();
      await openDraft(page, i);
      assert(state.traffic.slice(beforeReload).includes(`GET ${detailPath(i)}`));
      assert.equal(await field.inputValue(), value);
      assert.equal(await doc(page, i).getAttribute("data-revision"), "2");
      assert.equal(state.writes.length, i + 1);
      await page.getByText("← К реестру").click();
      await page.locator('[data-section="bcc"]').click();
    }
  });
  for (const status of [403, 409]) {
    await scenario(`all five editors: HTTP ${status} on Save, no retry or false success`, async (page, state) => {
      state.rejectSave = status;
      for (const [i, kind] of kinds.entries()) {
        await openDraft(page, i);
        const field = draftField(page, i);
        const initial = await field.inputValue();
        const start = state.traffic.length;
        await field.fill(`Unsaved${kind}`);
        await action(page, "save");
        const error = doc(page, i).getByRole("alert");
        await error.waitFor();
        assert.match(await error.innerText(), status === 403 ? /Нет права на запись/ : /Конфликт/);
        assert.doesNotMatch(await page.locator("body").innerText(), /Черновик сохранён|InternalErrorNotForDisplay/);
        assert.equal(await doc(page, i).getAttribute("data-revision"), "1");
        assert.equal(await field.inputValue(), `Unsaved${kind}`);
        assert(await field.isDisabled());
        assert(await page.locator('[data-action="save"]').isDisabled());
        assertSaveSequence(state, start, i, false);
        const beforeRead = state.traffic.length;
        await error.getByText("Перечитать данные").click();
        await page.locator(`[data-live-document="${fixtureId(i)}"][aria-busy="false"]`).waitFor();
        await error.waitFor({ state: "hidden" });
        assert(state.traffic.slice(beforeRead).includes(`GET ${detailPath(i)}`));
        assert.equal(await field.inputValue(), status === 403 ? initial : "OtherAuthor");
        assert.equal(await doc(page, i).getAttribute("data-revision"), status === 403 ? "1" : "2");
        assert.equal(state.writes.length, i + 1);
        await page.getByText("← К реестру").click();
        await page.locator('[data-section="bcc"]').click();
      }
    });
  }
  await scenario("revision conflict, uncertain write, no automatic retry", async (page, state) => {
    await open(page);
    const purpose = page.getByPlaceholder(/Одно предложение/);
    await purpose.fill("Concurrent"); state.docs[0].revision++;
    await action(page, "save"); await page.getByText(/изменились/).waitFor();
    assert.equal(state.writes.length, 0);
    await page.getByText("Перечитать данные").click(); await doc(page, 0).waitFor();
    state.broken = true;
    await purpose.fill("Network lost"); await action(page, "save");
    await page.getByText(/Результат операции не подтверждён/).waitFor();
    assert(await page.locator('[data-action="save"]').isDisabled());
    await page.getByText("Перечитать данные").click(); await doc(page, 0).waitFor();
    assert.equal(await purpose.inputValue(), "Network lost");
    assert.equal(state.writes.length, 1);
  });
  await scenario("explicit Publish, Revise, Deprecate, Start", async (page, state) => {
    await open(page);
    await action(page, "publish"); await page.locator('[data-action="revise"]').waitFor();
    await action(page, "revise"); await page.locator('[data-action="publish"]').waitFor();
    await page.getByText("Снять с использования").click();
    await page.getByPlaceholder("Причина устаревания").fill("Replaced");
    await action(page, "deprecate"); await doc(page, 0).getByText("Deprecated").waitFor();
    await page.getByText("← К реестру").click();
    await page.getByText("+ Создать контекст").click();
    await page.getByPlaceholder("Название контекста").fill("FreshLocalContext");
    await page.locator('[data-field="project"]').selectOption(project);
    await action(page, "start"); await page.locator('[data-live-document][data-revision="1"]').waitFor();
    assert.equal(state.writes.length, 4);
  });
  await scenario("new linked children and independent versioned APIs", async (page, state) => {
    state.docs[1] = state.docs[4] = null;
    await open(page);
    async function create(i) {
      await action(page, "start");
      await page.locator("[data-live-document][data-revision='1']").waitFor();
      assert.equal(await page.locator("[data-live-document]").getAttribute("data-live-document"), state.docs[i][ids[i]]);
    }
    await tab(page, "adc"); await page.getByText("+ Создать документ").click();
    await page.getByLabel(/Ключ агрегата/).fill("reaction");
    await page.getByPlaceholder("Имя агрегата").fill("Reaction");
    await page.getByPlaceholder("Создаётся когда...").fill("Start");
    await create(1);
    await tab(page, "mv"); await page.getByText("+ Создать документ").click();
    await page.getByPlaceholder("read_model.name").fill("orders");
    await page.locator("[data-live-form=mv] select").first().selectOption("Основная");
    await page.getByPlaceholder("GET /api/v1/...").fill("GET /api/v1/orders");
    await page.getByPlaceholder("NameReadModel").fill("Order");
    await create(4);
    await tab(page, "cmd");
    await page.getByText("Открыть реестр Command API").click();
    for (const [kind, i] of [["cmd", 2], ["qry", 3]]) {
      if (i === 3) { await page.getByText("← К реестру").click(); await page.locator("[data-section=qry]").click(); }
      await page.getByText(/\+ Создать .* API/).click();
      await page.locator('[data-field="project"]').selectOption(project);
      await page.getByPlaceholder("Имя контекста").fill("NewOrders");
      await page.getByPlaceholder("v", { exact: true }).fill("4.0.0");
      await create(i);
      assert.equal(state.docs[i].apiVersion, "4.0.0");
      assert(await page.getByPlaceholder("v", { exact: true }).evaluate((input) => input.readOnly));
      assert.equal(state.docs[i].sourceFields.producerServiceDesignId, undefined, kind);
    }
    assert.equal(state.writes.length, 4);
  });
  await scenario("four remaining kinds: Publish, Revise, Deprecate, terminal lock", async (page, state) => {
    Object.assign(state.docs[1], {
      valueObjects: [{ name: "ReactionId", isRoot: true, attributes: [{ name: "id", type: "Guid", required: true }] }],
      commands: [{ name: "Record", description: "Record reaction", inputVo: ["ReactionId"] }],
      events: [{ name: "Recorded", changedVo: ["ReactionId"], when: "Record" }],
    });
    for (const row of state.docs[4].views) Object.assign(row, {
      columns: [{ column: "id", dbType: "uuid", source: "Recorded.id", queryDto: "id" }],
      projections: [{ event: "Recorded", action: "INSERT", affected: ["id"] }],
      indexDefinitions: [{ name: `pk_${row.tableName}`, kind: "PrimaryKey", columns: ["id"] }],
      queryContract: { filters: [], sort: [], pagination: { defaultPageSize: 10, maxPageSize: 100 } },
    });
    await open(page);
    for (const [kind, i] of [["adc", 1], ["mv", 4], ["cmd", 2], ["qry", 3]]) {
      if (i === 1 || i === 4) await tab(page, kind);
      else { await page.getByText("← К реестру").click(); await standalone(page, kind, i); }
      await doc(page, i).waitFor();
      await action(page, "publish"); await doc(page, i).getByText("Published").waitFor();
      await action(page, "revise"); await doc(page, i).getByText("Draft").waitFor();
      await page.getByText("Снять с использования").click();
      await page.getByPlaceholder("Причина устаревания").fill("Replaced");
      await action(page, "deprecate"); await doc(page, i).getByText("Deprecated").waitFor();
      assert.equal(await page.locator("[data-action]").count(), 0);
      for (const operation of ["publish", "revise", "deprecate"]) {
        assert(state.writes.includes(`/api/v1/${paths[i]}/${fixtureId(i)}/${operation}`));
      }
    }
    assert.equal(state.writes.length, 12);
  });
  await scenario("pagination and delayed child discarded on switching BCC", async (page, state) => {
    state.other = { ...state.docs[0], id: fixtureId(88), designId: fixtureId(89), name: "OtherContext" };
    let release, started;
    const requestStarted = new Promise((resolve) => { started = resolve; });
    state.hold = { started, released: new Promise((resolve) => { release = resolve; }) };
    const search = page.getByRole("textbox", { name: "Поиск контекста" });
    await search.fill("Context");
    await page.locator(`[data-bcc-id="${fixtureId(0)}"]`).click();
    await doc(page, 0).waitFor();
    await Promise.race([requestStarted, page.getByRole("alert").waitFor()]);
    await page.getByText("← К реестру").click();
    await page.locator(`[data-bcc-id="${fixtureId(88)}"]`).click();
    await doc(page, 88).waitFor(); release();
    await tab(page, "mv"); await page.getByText(/нет связанного документа/).waitFor();
    assert.equal(await doc(page, 4).count(), 0);
    await tab(page, "bcc");
    assert.equal(await page.getByPlaceholder("Название контекста").inputValue(), "OtherContext");
    assert.equal(state.writes.length, 0);
  });
  await scenario("test-only pinned set: atomic 5/5, read-only even for author, stale rejection", async (page, state) => {
    const kinds = ["bcc", "adc", "cmd", "qry", "mv"];
    const items = state.docs.map((row, i) => {
      row.status = "Published";
      const { designId, apiVersion, modelEdition, revision, contentHash, sourceFieldsHash } = row;
      return { ref: { kind: kinds[i], documentId: row[ids[i]], designId, ...(apiVersion ? { apiVersion } : {}) }, modelEdition, revision, contentHash, sourceFieldsHash };
    });
    const release = { format: 1, environment: "dtf-test", project, service: fixtureId(0), items };
    const releaseId = createHash("sha256").update(canonicalJson(release)).digest("hex");
    await page.getByText("Открыть закреплённый комплект").click();
    await page.getByLabel("JSON комплекта").fill(JSON.stringify({ releaseId, release }));
    const start = state.reads.length;
    await page.getByText("Проверить и открыть").click();
    await page.locator(`[data-release-id="${releaseId}"]`).waitFor();
    assert.equal(state.reads.length - start, 5);
    for (const [i, kind] of kinds.entries()) {
      await tab(page, kind); await doc(page, i).waitFor();
      assert.equal(await page.locator("[data-action]").count(), 0);
      assert.equal(await page.locator("[data-live-form] fieldset[disabled]").count(), 1, kind);
      assert(await page.locator("[data-live-form] fieldset input").first().isDisabled(), kind);
    }
    state.docs[4].revision++;
    await page.getByText("Обновить", { exact: true }).click();
    await page.getByRole("alert").waitFor();
    assert.equal(await page.locator("[data-live-document]").count(), 0);
    assert.equal(state.writes.length, 0);
  });
  console.log(`${passed} browser scenarios passed (intercepted IdP and API, no deployed services)`);
} finally { await browser.close(); }
