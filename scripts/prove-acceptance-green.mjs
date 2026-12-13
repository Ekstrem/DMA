// Доказательство «зелёного пути» ДО выкатки: заглушка сервиса с ИСПРАВЛЕННОЙ семантикой
// (save применяет поля при неизменном canonical и поднимает version; publish строит маршрут по uriName;
//  row = (designId, apiVersion), счётчик строк для проверки reuse).
// Прогоняем против неё все три зонда @FE по ДВА раза и проверяем: exit 0 у всех, строки не растут.
import http from "node:http";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";

const rows = new Map(); // key = designId|apiVersion → {id, kind, doc}
// шаблонный «продуктовый» документ: маршрутному зонду нужен endpoint с command и объявленный Request DTO
rows.set("seed-design|1.0.0", { id: "id-seed", kind: "cmd", designId: "seed-design", apiVersion: "1.0.0", doc: { contextName: "seed", status: "Published", version: 1, apiVersion: "1.0.0", designId: "seed-design", endpoints: [{ method: "POST", uri: "/api/v1/seed", command: "Seed", requestDto: "SeedRequest", state: "New" }], requestDtos: [{ name: "SeedRequest", fields: [] }], responseDto: { ok: "bool" } } });
let seq = 0;
const H = { "Content-Type": "application/json" };

/** sourceFieldsHash по ADR-005: SHA-256 канонизированных sourceFields (порядок ключей фиксируем сортировкой). */
function sfHashOf(sourceFields) {
  if (!sourceFields || typeof sourceFields !== "object") return null;
  const canon = JSON.stringify(Object.keys(sourceFields).sort().map((k) => [k, sourceFields[k]]));
  return createHash("sha256").update(canon).digest("hex");
}

function startRow(kind, designId, apiVersion, doc) {
  const key = `${designId}|${apiVersion}`;
  if (rows.has(key)) return { conflict: true, row: rows.get(key) };
  const row = { id: `id-${++seq}`, kind, designId, apiVersion, revision: 1, doc: { ...doc, status: "Draft", version: 1, modelEdition: "1.0", designId, apiVersion, revision: 1, sourceFieldsHash: sfHashOf(doc.sourceFields) } };
  rows.set(key, row);
  return { row };
}

const server = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", () => {
    const j = body ? JSON.parse(body) : {};
    const u = req.url;
    const json = (code, o) => { res.writeHead(code, H); res.end(JSON.stringify(o)); };
    const findById = (id) => [...rows.values()].find((r) => r.id === id);

    // ── command-apis ──
    if (u.startsWith("/api/v1/command-apis/by-design/")) {
      const designId = decodeURIComponent(u.split("/by-design/")[1]);
      const list = [...rows.values()].filter((r) => r.kind === "cmd" && r.designId === designId).map((r) => ({ commandApiId: r.id, ...r.doc }));
      return json(200, list);
    }
    if (u.startsWith("/api/v1/command-apis")) {
      const rest = u.replace("/api/v1/command-apis", "");
      if (req.method === "GET" && (rest === "" || rest.startsWith("?"))) {
        const list = [...rows.values()].filter((r) => r.kind === "cmd").map((r) => ({ commandApiId: r.id, contextName: r.doc.contextName, designId: r.designId, apiVersion: r.apiVersion, status: r.doc.status, version: r.doc.version }));
        return json(200, { items: list, total: list.length, page: 1, pageSize: 100 });
      }
      if (req.method === "POST" && rest === "") {
        const r = startRow("cmd", j.designId, j.apiVersion ?? "1.0.0", j);
        if (r.conflict) return json(409, { reasons: ["designId+apiVersion conflict"] });
        return json(200, { commandApiId: r.row.id, version: 1 });
      }
      const m = rest.match(/^\/([^/]+)(?:\/(draft|publish|revise|deprecate|openapi))?$/);
      if (m) {
        const row = findById(m[1]);
        if (!row) return json(404, { reasons: ["not found"] });
        if (!m[2] && req.method === "GET") return json(200, { commandApiId: row.id, ...row.doc });
        if (m[2] === "openapi") return json(200, { paths: { [`/api/v1/${row.doc.uriName ?? "ctx"}`]: { post: {} } } });
        if (m[2] === "revise") { row.doc.status = "Draft"; row.doc.version += 1; return json(200, { version: row.doc.version }); }
        if (m[2] === "deprecate") { row.doc.status = "Deprecated"; row.doc.version += 1; return json(200, { version: row.doc.version }); }
        if (m[2] === "draft") {
          // ADR-005: аннотации применяются, version НЕ меняется (version = MAJOR.MINOR канона, revision — ось канона)
          const keepStatus = row.doc.status;
          // ADR-005: аннотации применяются, version и revision не меняются, меняется ТОЛЬКО sourceFieldsHash
          row.doc = { ...j, status: keepStatus, version: row.doc.version, modelVersion: row.doc.modelVersion ?? "1.0", revision: row.revision, designId: row.designId, apiVersion: row.apiVersion, sourceFieldsHash: sfHashOf(j.sourceFields) };
          return json(200, { version: row.doc.version });
        }
        if (m[2] === "publish") { row.doc.status = "Published"; row.doc.version += 1; return json(200, { status: "Published", version: row.doc.version, reasons: [] }); }
      }
      return json(404, {});
    }

    // ── bounded-contexts ──
    if (u.startsWith("/api/v1/bounded-contexts")) {
      const rest = u.replace("/api/v1/bounded-contexts", "");
      if (req.method === "GET" && (rest === "" || rest.startsWith("?"))) {
        const q = new URL(`http://x${u}`).searchParams.get("designId");
        const list = [...rows.values()].filter((r) => r.kind === "bcc" && (!q || r.designId === q)).map((r) => ({ id: r.id, name: r.doc.name, designId: r.designId, status: r.doc.status, version: r.doc.version }));
        return json(200, { items: list, total: list.length, page: 1, pageSize: 100 });
      }
      if (req.method === "POST" && rest === "") {
        const r = startRow("bcc", j.designId, "1.0.0", j);
        if (r.conflict) return json(409, { reasons: ["designId conflict"] });
        return json(200, { id: r.row.id, version: 1 });
      }
      const m = rest.match(/^\/([^/]+)(?:\/(draft|revise|deprecate))?$/);
      if (m) {
        const row = findById(m[1]);
        if (!row) return json(404, {});
        if (!m[2] && req.method === "GET") return json(200, { id: row.id, ...row.doc });
        if (m[2] === "revise") { row.doc.status = "Draft"; row.doc.version += 1; return json(200, { version: row.doc.version }); }
        if (m[2] === "deprecate") { row.doc.status = "Deprecated"; row.doc.version += 1; return json(200, { version: row.doc.version }); }
        if (m[2] === "draft") {
          const keepStatus = row.doc.status;
          row.doc = { ...j, status: keepStatus, version: row.doc.version, modelVersion: row.doc.modelVersion ?? "1.0", revision: row.revision, designId: row.designId, sourceFieldsHash: sfHashOf(j.sourceFields) };
          return json(200, { version: row.doc.version });
        }
      }
      return json(404, {});
    }
    json(404, {});
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const host = `http://127.0.0.1:${server.address().port}`;
console.log(`заглушка исправленного сервиса: ${host}`);

const probes = ["check-source-fields-diff", "check-uri-name-diff", "check-uri-name-route"];
const results = [];
for (let round = 1; round <= 2; round++) {
  for (const p of probes) {
    // spawn (не spawnSync!): синхронный вызов блокирует event loop, и заглушка в этом же процессе не может ответить
    const r = await new Promise((resolve) => {
      const c = spawn("node", [`scripts/${p}.mjs`], { env: { ...process.env, LIVE_HOST: host, BCC_BASE_URL: `${host}/api/v1/bounded-contexts` } });
      let out = ""; c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (out += d));
      c.on("close", (code) => resolve({ status: code, stdout: out, stderr: "" }));
    });
    const rowCount = [...rows.values()].filter((x) => x.kind === (p === "check-source-fields-diff" ? "bcc" : "cmd")).length;
    results.push({ round, probe: p, code: r.status, rowCount });
    console.log(`круг ${round}: ${p} → exit ${r.status} | строк этого артефакта: ${rowCount}`);
    if (r.status !== 0) console.log((r.stdout + r.stderr).split("\n").filter((l) => /NOOP|НЕ ВЫПОЛНЕН|база|цель/.test(l)).slice(0, 3).map((l) => "    " + l.trim()).join("\n"));
  }
}
server.close();
const allGreen = results.every((x) => x.code === 0);
// стабильность мерим между КРУГАМИ: первый круг создаёт фикстуры (это разово), дальше строк быть не должно
const lastOf = (round, pred) => results.filter((x) => x.round === round && pred(x)).at(-1)?.rowCount;
const bccRows = [lastOf(1, (x) => x.probe === "check-source-fields-diff"), lastOf(2, (x) => x.probe === "check-source-fields-diff")];
const cmdRows = [lastOf(1, (x) => x.probe !== "check-source-fields-diff"), lastOf(2, (x) => x.probe !== "check-source-fields-diff")];
const stable = bccRows[0] === bccRows[1] && cmdRows[0] === cmdRows[1];
console.log(`\nвердикт: все прогоны exit 0 = ${allGreen} | строки не растут между кругами = ${stable} (bcc ${bccRows.join("/")} | cmd ${cmdRows.join("/")})`);
console.log(allGreen && stable ? "ЗЕЛЁНЫЙ ПУТЬ ПРИЁМКИ ДОКАЗАН: на исправленном сервисе зонды дают 0, reuse держит строки" : "ЗЕЛЁНЫЙ ПУТЬ НЕ ПОДТВЕРЖДЁН");
process.exitCode = allGreen && stable ? 0 : 1;
