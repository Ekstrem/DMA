// Доказательство, что negative-control прибор умеет давать 0 по критерию ADR-005:
// поля аннотаций ПРИМЕНЕНЫ (readback), version осталась прежней, revision не наблюдаем (нет в DTO).
import http from "node:http";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";

const TOOL = "check-uri-name-diff";
const id = (seed) => {
  const h = createHash("sha1").update(`${TOOL}:${seed}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const docs = [
  { seed: "uriName", id: id("uriName"), v: 1 },
  { seed: "noEndpointsReason", id: id("noEndpointsReason"), v: 1 },
  { seed: "sourceFields", id: id("sourceFields"), v: 1 },
];
// применённые аннотации — то, что должен увидеть readback
const APPLIED = { uriName: "probe-uri-v2", noEndpointsReason: "probe: reason two", sourceFields: { project: "DTF" } };

const server = http.createServer((req, res) => {
  const H = { "Content-Type": "application/json" };
  const u = req.url;
  const json = (o) => { res.writeHead(200, H); res.end(JSON.stringify(o)); };
  if (u.includes("/by-design/")) {
    const designId = decodeURIComponent(u.split("/by-design/")[1]);
    const d = docs.find((x) => x.id.startsWith(designId.slice(0, 8))) ?? docs[0];
    return json([{ commandApiId: d.id, status: "Draft", version: d.v, modelEdition: "1.0" }]);
  }
  const detail = u.match(/^\/api\/v1\/command-apis\/([^/?]+)$/);
  if (detail) {
    const d = docs.find((x) => x.id === detail[1]) ?? docs[0];
    return json({ commandApiId: d.id, status: "Draft", version: d.v, modelEdition: "1.0", ...APPLIED });
  }
  if (u.startsWith("/api/v1/command-apis")) {
    const items = docs.map((d) => ({ commandApiId: d.id, status: "Draft", version: d.v, modelEdition: "1.0" }));
    return json({ items, total: items.length, page: 1, pageSize: 100 });
  }
  res.writeHead(404, H); res.end("{}");
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const host = `http://127.0.0.1:${server.address().port}`;
const r = await new Promise((resolve) => {
  const c = spawn("node", ["scripts/check-fixture-versions.mjs"], { env: { ...process.env, LIVE_HOST: host } });
  let out = ""; c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (out += d));
  c.on("close", (code) => resolve({ code, out }));
});
server.close();
console.log(r.out.trim());
const ok = r.code === 0 && /поля аннотаций применены/.test(r.out);
console.log(ok ? "ПРИБОР УМЕЕТ ДАВАТЬ 0: поля применены при неизменной version (ADR-005)" : "ПРИБОР НЕ РАСПОЗНАЛ НОРМУ");
process.exitCode = ok ? 0 : 1;
