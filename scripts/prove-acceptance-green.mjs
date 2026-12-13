// prove-acceptance-green — доказательство приёмки ДО выкатки и НЕГАТИВНЫЙ контроль прибора.
//
// 1. Поднимаем заглушку сервиса с семантикой ADR-005 §3:
//    • изменились ТОЛЬКО sourceFields (аннотация) → modelEdition и revision НЕ меняются, меняется sourceFieldsHash;
//    • изменилось каноническое поле (uriName/noEndpointsReason/endpoints…) → MINOR + revision.
//    Прогоняем три зонда ДВАЖДЫ: все обязаны дать exit 0, строки реестра между кругами не растут.
// 2. НЕГАТИВНЫЙ КОНТРОЛЬ: поднимаем ВТОРУЮ заглушку с дефектом (оси растут на любой правке, включая аннотацию)
//    и ждём, что зонд аннотаций покраснеет (exit 1). Если он остался зелёным — прибор слеп, и весь proof
//    ничего не доказывает; тогда завершение с exit 1.
import http from "node:http";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";

/** sourceFieldsHash: SHA-256 канонизированных sourceFields (порядок ключей фиксирован сортировкой). */
function sfHashOf(sourceFields) {
  if (!sourceFields || typeof sourceFields !== "object") return null;
  const canon = JSON.stringify(Object.keys(sourceFields).sort().map((k) => [k, sourceFields[k]]));
  return createHash("sha256").update(canon).digest("hex");
}

/** MINOR+1 для modelEdition (MAJOR.MINOR): 1.0 → 1.1, 1.9 → 1.10. */
function bumpMinor(v) {
  const [maj, min] = String(v ?? "1.0").split(".");
  return `${Number(maj) || 1}.${(Number(min) || 0) + 1}`;
}

const CANON_FIELDS = ["uriName", "noEndpointsReason", "endpoints", "busEvents", "requestDtos", "responseDto"];

/** Одна заглушка на указанном порту. defect=true — «плохой сервис»: оси растут на любой правке. */
function makeServer({ defect = false } = {}) {
  const rows = new Map(); // key = designId|apiVersion → {id, kind, doc, revision}
  let seq = 0;
  const startRow = (kind, designId, apiVersion, doc) => {
    const key = `${designId}|${apiVersion}`;
    if (rows.has(key)) return { conflict: true };
    const row = { id: `id-${++seq}`, kind, designId, apiVersion, revision: 1, doc: { ...doc, status: "Draft", modelEdition: "1.0", revision: 1, designId, apiVersion, sourceFieldsHash: sfHashOf(doc.sourceFields) } };
    rows.set(key, row);
    return { row };
  };

  // Seed-документ: маршрутному зонду нужен endpoint с command и объявленный Request DTO (иначе «шаблон не собрать»).
  rows.set("seed-design|1.0.0", {
    id: "id-seed", kind: "cmd", designId: "seed-design", apiVersion: "1.0.0", revision: 1,
    doc: { contextName: "seed", status: "Published", modelEdition: "1.0", revision: 1, designId: "seed-design", apiVersion: "1.0.0", uriName: "seed", endpoints: [{ method: "POST", uri: "/api/v1/seed", command: "Seed", requestDto: "SeedRequest", state: "New" }], busEvents: [], requestDtos: [{ name: "SeedRequest", fields: [] }], responseDto: { ok: "bool" }, sourceFields: {} },
  });

  const server = http.createServer((req, res) => {
    let body = ""; req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = body ? JSON.parse(body) : {};
      const u = req.url;
      const json = (code, o) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
      const findById = (id) => [...rows.values()].find((r) => r.id === id);

      if (u.startsWith("/api/v1/command-apis/by-design/")) {
        const designId = decodeURIComponent(u.split("/by-design/")[1]);
        return json(200, [...rows.values()].filter((r) => r.kind === "cmd" && r.designId === designId).map((r) => ({ commandApiId: r.id, ...r.doc })));
      }
      if (u.startsWith("/api/v1/command-apis")) {
        const rest = u.replace("/api/v1/command-apis", "");
        if (req.method === "GET" && (rest === "" || rest.startsWith("?"))) {
          const list = [...rows.values()].filter((r) => r.kind === "cmd").map((r) => ({ commandApiId: r.id, contextName: r.doc.contextName, designId: r.designId, apiVersion: r.apiVersion, status: r.doc.status, modelEdition: r.doc.modelEdition, revision: r.doc.revision }));
          return json(200, { items: list, total: list.length, page: 1, pageSize: 100 });
        }
        if (req.method === "POST" && rest === "") {
          const r = startRow("cmd", j.designId, j.apiVersion ?? "1.0.0", j);
          if (r.conflict) return json(409, { reasons: ["designId+apiVersion conflict"] });
          return json(200, { commandApiId: r.row.id, modelEdition: "1.0", revision: 1 });
        }
        const m = rest.match(/^\/([^/]+)(?:\/(draft|publish|revise|deprecate|openapi))?$/);
        if (m) {
          const row = findById(m[1]);
          if (!row) return json(404, { reasons: ["not found"] });
          if (!m[2] && req.method === "GET") return json(200, { commandApiId: row.id, ...row.doc });
          if (m[2] === "openapi") return json(200, { paths: { [`/api/v1/${row.doc.uriName ?? "ctx"}`]: { post: {} } } });
          if (m[2] === "revise") { row.doc.status = "Draft"; row.doc.version = (row.doc.version ?? 0) + 1; return json(200, { version: row.doc.version }); }
          if (m[2] === "deprecate") { row.doc.status = "Deprecated"; return json(200, { status: "Deprecated" }); }
          if (m[2] === "draft") {
            const canonChanged = defect || CANON_FIELDS.some((f) => JSON.stringify(row.doc[f] ?? null) !== JSON.stringify(j[f] ?? null));
            const nextModelEdition = canonChanged ? bumpMinor(row.doc.modelEdition ?? "1.0") : row.doc.modelEdition ?? "1.0";
            const nextRevision = canonChanged ? row.revision + 1 : row.revision;
            row.revision = nextRevision;
            const keepStatus = row.doc.status;
            row.doc = { ...j, status: keepStatus, modelEdition: nextModelEdition, revision: nextRevision, designId: row.designId, apiVersion: row.apiVersion, sourceFieldsHash: sfHashOf(j.sourceFields) };
            return json(200, { modelEdition: nextModelEdition, revision: nextRevision });
          }
          if (m[2] === "publish") { row.doc.status = "Published"; return json(200, { status: "Published", reasons: [] }); }
        }
        return json(404, {});
      }

      if (u.startsWith("/api/v1/bounded-contexts")) {
        const rest = u.replace("/api/v1/bounded-contexts", "");
        if (req.method === "GET" && (rest === "" || rest.startsWith("?"))) {
          const q = new URL(`http://x${u}`).searchParams.get("designId");
          const list = [...rows.values()].filter((r) => r.kind === "bcc" && (!q || r.designId === q)).map((r) => ({ id: r.id, name: r.doc.name, designId: r.designId, status: r.doc.status, modelEdition: r.doc.modelEdition, revision: r.doc.revision }));
          return json(200, { items: list, total: list.length, page: 1, pageSize: 100 });
        }
        if (req.method === "POST" && rest === "") {
          const r = startRow("bcc", j.designId, "1.0.0", j);
          if (r.conflict) return json(409, { reasons: ["designId conflict"] });
          return json(200, { id: r.row.id, modelEdition: "1.0", revision: 1 });
        }
        const m = rest.match(/^\/([^/]+)(?:\/(draft|revise|deprecate))?$/);
        if (m) {
          const row = findById(m[1]);
          if (!row) return json(404, {});
          if (!m[2] && req.method === "GET") return json(200, { id: row.id, ...row.doc });
          if (m[2] === "revise") { row.doc.status = "Draft"; return json(200, {}); }
          if (m[2] === "deprecate") { row.doc.status = "Deprecated"; return json(200, {}); }
          if (m[2] === "draft") {
            const canonChanged = defect || CANON_FIELDS.some((f) => JSON.stringify(row.doc[f] ?? null) !== JSON.stringify(j[f] ?? null));
            const nextModelEdition = canonChanged ? bumpMinor(row.doc.modelEdition ?? "1.0") : row.doc.modelEdition ?? "1.0";
            const nextRevision = canonChanged ? row.revision + 1 : row.revision;
            row.revision = nextRevision;
            const keepStatus = row.doc.status;
            row.doc = { ...j, status: keepStatus, modelEdition: nextModelEdition, revision: nextRevision, designId: row.designId, sourceFieldsHash: sfHashOf(j.sourceFields) };
            return json(200, { modelEdition: nextModelEdition, revision: nextRevision });
          }
        }
        return json(404, {});
      }
      json(404, {});
    });
  });
  return { server, rows, listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`))) };
}

/** Прогон зонда как дочернего процесса (async spawn: синхронный вызов заблокировал бы цикл событий). */
const runProbe = (probe, host) => new Promise((resolve) => {
  const c = spawn(process.execPath, [`scripts/${probe}.mjs`], { env: { ...process.env, LIVE_HOST: host, BCC_BASE_URL: `${host}/api/v1/bounded-contexts` } });
  let out = ""; c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (out += d));
  c.on("close", (code) => resolve({ code, out }));
});

const PROBES = ["check-source-fields-diff", "check-uri-name-diff", "check-uri-name-route"];

// ── 1. ЗЕЛЁНЫЙ ПУТЬ: нормативная заглушка, два круга ─────────────────────────────────────────────
const good = makeServer();
const goodHost = await good.listen();
console.log(`заглушка нормативной семантики: ${goodHost}`);
const results = [];
for (let round = 1; round <= 2; round++) {
  for (const p of PROBES) {
    const r = await runProbe(p, goodHost);
    const rowCount = [...good.rows.values()].filter((x) => x.kind === (p === "check-source-fields-diff" ? "bcc" : "cmd")).length;
    results.push({ round, probe: p, code: r.code, rowCount });
    console.log(`круг ${round}: ${p} → exit ${r.code} | строк этого артефакта: ${rowCount}`);
    if (r.code !== 0) console.log(r.out.split("\n").filter((l) => /НЕ ВЫПОЛНЕН|НАРУШЕНИЕ|NOOP|база|цель/.test(l)).slice(0, 2).map((l) => "    " + l.trim()).join("\n"));
  }
}
good.server.close();
const allGreen = results.every((x) => x.code === 0);
const lastOf = (round, pred) => results.filter((x) => x.round === round && pred(x)).at(-1)?.rowCount;
const bccRows = [lastOf(1, (x) => x.probe === "check-source-fields-diff"), lastOf(2, (x) => x.probe === "check-source-fields-diff")];
const cmdRows = [lastOf(1, (x) => x.probe !== "check-source-fields-diff"), lastOf(2, (x) => x.probe !== "check-source-fields-diff")];
const stable = bccRows[0] === bccRows[1] && cmdRows[0] === cmdRows[1];

// ── 2. НЕГАТИВНЫЙ КОНТРОЛЬ: дефектная заглушка, зонд аннотаций обязан покраснеть ────────────────
const bad = makeServer({ defect: true });
const badHost = await bad.listen();
console.log(`заглушка ДЕФЕКТНОЙ семантики (оси растут от аннотации): ${badHost}`);
const badRun = await runProbe("check-uri-name-diff", badHost);
bad.server.close();
const blind = badRun.code === 0;
console.log(`негативный контроль: дефектная заглушка → check-uri-name-diff exit ${badRun.code} ${blind ? "— ЗОНД СЛЕП (обязан был покраснеть)" : "— покраснел, как должен"}`);

console.log(`\nвердикт: зелёный путь = ${allGreen} | строки между кругами не растут = ${stable} (bcc ${bccRows.join("/")} | cmd ${cmdRows.join("/")}) | негативный контроль = ${blind ? "ПРОВАЛ" : "OK"}`);
const ok = allGreen && stable && !blind;
console.log(ok ? "ЗЕЛЁНЫЙ ПУТЬ И ЧУВСТВИТЕЛЬНОСТЬ ПРИБОРА ДОКАЗАНЫ" : "ДОКАЗАТЕЛЬСТВО НЕ СОСТОЯЛОСЬ");
process.exitCode = ok ? 0 : 1;
