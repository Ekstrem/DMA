// check-ui-smoke — систематическая проверка интерфейса НАСТОЯЩИМ замером, а не наличием узлов.
//
// ЗАЧЕМ: 2026-12-13 визуальная проверка нашла дефект, который не видели ни тесты, ни сборка: поля
// «Имя контекста»/«версия» имели непустые значения, но ширину 18px и 356px — читать и править нельзя.
// Класс: «проверка увидела узел в DOM ≠ пользователь видит значение». Здесь проверяется ГЕОМЕТРИЯ
// и ошибки консоли на всех вкладках, а не присутствие элементов.
//
// Метод: CDP к уже запущенному Edge (--remote-debugging-port=9222), адрес приложения APP_URL
// (по умолчанию dev-сервер 5180). Ключ и адрес стенда — как у остальных приборов (@DO-конвенция):
// bcApi.baseUrl/bcApi.apiKey в localStorage; если ключ не задан — работаем в snapshot-режиме.
//
// Выход: 0 = все вкладки открылись, ошибок консоли нет, схлопнутых полей нет; 1 = есть проблемы (список);
// 2 = не удалось выполнить (нет браузера/приложения) — это НЕ «интерфейс плохой».
//
// В npm test/CI не включать: нужен браузер и (для live) ключ.
import fs from "node:fs";

const APP = process.env.APP_URL || "http://127.0.0.1:5180/DMA/";
import { resolveHost, failTarget } from "./lib/target.mjs";
const HOST = (() => { try { return resolveHost("LIVE_HOST"); } catch (e) { failTarget(e); } })();;
const KEY_FILE = (process.env.BCC_API_KEY_FILE || process.env.BCC_API_KEY || "").trim();
if (!KEY_FILE) { console.error("НЕ ПРОВЕРЕНО: BCC_API_KEY_FILE/BCC_API_KEY не задан — ключ берётся только из окружения"); process.exit(2); }
const KEY = fs.existsSync(KEY_FILE) ? fs.readFileSync(KEY_FILE, "utf8").trim() : "";
const MIN_FIELD_WIDTH = 40; // уже — поле непригодно (18px ловилось бы)
// Проверяем только ТЕКСТОВЫЕ поля: radio/checkbox по определению 13px, и первый прогон этого прибора
// выдал на них 7 ложных «схлопнутых полей» (проверено: type=radio) — класс «прибор соврал», поймано на себе.
const TEXT_TYPES = new Set(["text", "number", "search", "email", "url", "tel", "password", ""]);

const TABS = [
  { re: "/0\\. Контекст/", name: "0.Контекст", marker: "data-registry-project" },
  { re: "/1\\. BC Canvas/", name: "1.BC Canvas", marker: null },
  { re: "/2\\. Aggregate/", name: "2.Aggregate", marker: null },
  { re: "/3\\. Command API/", name: "3.Command API", marker: null },
  { re: "/4\\. Query API/", name: "4.Query API", marker: null },
  { re: "/5\\. MV/", name: "5.MV", marker: null },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  let targets;
  try {
    targets = await (await fetch("http://127.0.0.1:9222/json/list")).json();
  } catch {
    console.error("ui-smoke: браузер с --remote-debugging-port=9222 недоступен");
    process.exit(2);
  }
  const page = targets.find((t) => t.type === "page");
  let wsUrl = page?.webSocketDebuggerUrl;
  if (!wsUrl) {
    try {
      const created = await (await fetch("http://127.0.0.1:9222/json/new?about:blank", { method: "PUT" })).json();
      wsUrl = created.webSocketDebuggerUrl;
    } catch {
      console.error("ui-smoke: не удалось создать вкладку");
      process.exit(2);
    }
  }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  let seq = 0; const pending = new Map(); const consoleErrors = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") consoleErrors.push((m.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 120));
    if (m.method === "Runtime.exceptionThrown") consoleErrors.push(String(m.params.exceptionDetails?.exception?.description ?? "exception").slice(0, 120));
    if (m.id && pending.has(m.id)) { const q = pending.get(m.id); pending.delete(m.id); q(m.result); }
  });
  const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.value ?? null;
  return { ws, send, ev, consoleErrors };
}

const { ws, send, ev, consoleErrors } = await connect();
await send("Page.enable"); await send("Runtime.enable");
await send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await send("Page.navigate", { url: APP });
await sleep(3000);
if (KEY) {
  await ev(`localStorage.setItem("bcApi.baseUrl", "${HOST}/api/v1/bounded-contexts"); localStorage.setItem("bcApi.apiKey", ${JSON.stringify(KEY)}); "ok"`);
  await send("Page.navigate", { url: APP });
  await sleep(3500);
}
// Счётчик «Всего: N» читаем ДО выбора контекста: после клика «Выбрать» приложение уходит на вкладку
// канваса, и реестр со счётчиком исчезает с экрана (поймано на себе: проверка давала ложный красный на dev).
const registryTotal = await ev(`(document.body.innerText.match(/Всего:\\s*\\d+/)||[])[0] || null`);
// выбрать первый контекст, чтобы вкладки 1–5 получили designId.
// Раскрываем ВСЕ группы (на живом сайте реестр может быть свёрнут целиком), затем берём первую кнопку
// «Выбрать» в документе — иначе проверка шла бы на демо-данных, а не на живом документе.
await ev(`(() => { [...document.querySelectorAll("[data-registry-project]")].forEach(e=>{ if(e.dataset.open==="false") e.click(); }); return 0; })()`);
await sleep(1200);
const picked = await ev(`(() => { const b=[...document.querySelectorAll("button")].find(x=>/Выбрать/.test(x.textContent)); if(b){b.click(); return true;} return false; })()`);
await sleep(2500);

const rows = [];
for (const t of TABS) {
  consoleErrors.length = 0;
  const clicked = await ev(`(() => { const b=[...document.querySelectorAll("button")].find(x=>${t.re}.test(x.textContent)); if(b){b.click(); return true;} return false; })()`);
  await sleep(1800);
  const geo = await ev(`JSON.stringify([...document.querySelectorAll("input")].filter(i=>i.offsetParent!==null).map(i=>{const r=i.getBoundingClientRect();return {ph:i.placeholder||"(без)", t:(i.type||"text"), w:Math.round(r.width)};}))`);
  const all = JSON.parse(geo || "[]");
  const list = all.filter((i) => TEXT_TYPES.has(String(i.t).toLowerCase()));
  const narrow = list.filter((i) => i.w > 0 && i.w < MIN_FIELD_WIDTH);
  const zero = list.filter((i) => i.w === 0);
  const markerOk = t.marker ? await ev(`!!document.querySelector('[${t.marker}]')`) : null;
  rows.push({ tab: t.name, clicked, inputs: list.length, narrow, zero, errors: [...consoleErrors], markerOk });
}

await send("Page.close").catch(() => {});
ws.close();

const pad = (v, n) => String(v).padEnd(n);
console.log(`ui-smoke: приложение ${APP} | выбран контекст: ${picked} | порог ширины поля: ${MIN_FIELD_WIDTH}px`);
console.log(pad("вкладка", 16) + pad("открылась", 11) + pad("полей", 7) + pad("схлопнутых", 12) + "ошибок консоли");
for (const r of rows) console.log(pad(r.tab, 16) + pad(r.clicked ? "да" : "НЕТ", 11) + pad(r.inputs, 7) + pad(r.narrow.length, 12) + r.errors.length);

let problems = 0;
// КАЛИБРОВКА 2026-12-13 (ложный зелёный на живом сайте): смоук сообщал «OK», хотя реестр был ПУСТ —
// с origin GitHub Pages запросы к стенду блокируются CORS (allow-origin = только 127.0.0.1:5180), и данные
// не загружались. Прибор обязан проверять, что ДАННЫЕ ПРИШЛИ, а не только что вкладки открылись.
if (KEY && !picked) {
  console.log("  ✗ контекст не выбран: реестр пуст или недоступен — вкладки 1–5 проверялись без живого документа");
  problems += 1;
}
if (KEY && !registryTotal) {
  console.log("  ✗ нет счётчика «Всего: N» — живые данные не загрузились (проверь CORS/origin стенда)");
  problems += 1;
}
for (const r of rows) {
  if (!r.clicked) { console.log(`  ✗ вкладка не открылась: ${r.tab}`); problems += 1; }
  if (r.narrow.length) { console.log(`  ✗ схлопнутые поля на «${r.tab}»: ${r.narrow.map((n) => `${n.ph}=${n.w}px`).join(", ")}`); problems += 1; }
  if (r.errors.length) { console.log(`  ✗ ошибки консоли на «${r.tab}»: ${r.errors[0]}`); problems += 1; }
}
console.log("");
if (problems === 0) { console.log("ui-smoke: OK — все вкладки открылись, схлопнутых полей и ошибок консоли нет"); process.exitCode = 0; }
else { console.log(`ui-smoke: ПРОБЛЕМ ${problems} (список выше)`); process.exitCode = 1; }
