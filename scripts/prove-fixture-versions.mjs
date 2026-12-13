// Доказательство, что negative-control прибор умеет давать 0: заглушка с фикстурами v2+ (фикс применён).
import http from "node:http";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";

const TOOL = "check-uri-name-diff";
const id = (seed) => {
  const h = createHash("sha1").update(`${TOOL}:${seed}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const docs = [
  { seed: "uriName", id: id("uriName"), v: 2 },
  { seed: "noEndpointsReason", id: id("noEndpointsReason"), v: 2 },
  { seed: "sourceFields", id: id("sourceFields"), v: 2 },
];

const server = http.createServer((req, res) => {
  const H = { "Content-Type": "application/json" };
  const u = req.url;
  const json = (o) => { res.writeHead(200, H); res.end(JSON.stringify(o)); };
  if (u.includes("/by-design/")) {
    const designId = decodeURIComponent(u.split("/by-design/")[1]);
    const d = docs.find((x) => x.id.startsWith(designId.slice(0, 8))) ?? docs[0];
    return json([{ commandApiId: d.id, status: "Draft", version: d.v }]);
  }
  if (u.startsWith("/api/v1/command-apis")) {
    const items = docs.map((d) => ({ commandApiId: d.id, status: "Draft", version: d.v }));
    return json({ items, total: items.length, page: 1, pageSize: 100 }); // total = фактическое число строк (иначе §13 справедливо откажет)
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
const ok = r.code === 0 && /все фикстуры v2\+/.test(r.out);
console.log(ok ? "ПРИБОР УМЕЕТ ДАВАТЬ 0: на «фикс применён» (v2+) exit 0" : "ПРИБОР НЕ РАСПОЗНАЛ ФИКС");
process.exitCode = ok ? 0 : 1;
