// check-uri-name-route — живой Publish-зонд маршрута uriName (критерий FE-023) на СТАБИЛЬНОМ designId (FE-025).
//
// REUSE (FE-025): total реестра = СТРОКИ = пара (designId, apiVersion), поэтому зонд держит один и тот же
// designId (sha1 от имени инструмента) и фиксированный apiVersion=1.0.0. Повторные прогоны добавляют только
// VERSION у того же документа (Revise → Publish), а не новые строки. Проба не уводится в Deprecated —
// она объявленная фикстура с меткой probe.tool/probe.reuse (иначе следующий прогон упрётся в занятую пару).
//
// Что доказывает: сервис публикует документ и строит маршрут ИЗ slug — то есть предпросмотр формы совпадает
// с требованием сервиса. Выход: 0 = маршрут по slug; 1 = не совпало; 2 = не выполнить.
import fs from "node:fs";
import { createHash } from "node:crypto";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || process.env.BCC_API_KEY || "").trim();
if (!KEY_FILE) { console.error("НЕ ПРОВЕРЕНО: BCC_API_KEY_FILE/BCC_API_KEY не задан — ключ берётся только из окружения"); process.exit(2); }
import { resolveHost, failTarget } from "./lib/target.mjs";
const HOST = (() => { try { return resolveHost("LIVE_HOST"); } catch (e) { failTarget(e); } })();;
const BASE = `${HOST}/api/v1/command-apis`;
const H = { Accept: "application/json", "X-Gravitee-Api-Key": fs.existsSync(KEY_FILE) ? fs.readFileSync(KEY_FILE, "utf8").trim() : "", "Content-Type": "application/json" };
const TOOL = "check-uri-name-route";
const API_VERSION = "1.0.0";
const SLUG = process.env.PROBE_SLUG || "probe-route";
const DESIGN_ID = (() => {
  // SEED: пары (designId, apiVersion) одноразовые — уведённый в Deprecated документ занимает пару НАВСЕГДА
  // (сервис отвечает 409), поэтому при смене seed создаётся новый документ ОДИН раз.
  const SEED = process.env.PROBE_SEED || "v3";
  const h = createHash("sha1").update(`${TOOL}:${SEED}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
})();
const MARK = { "probe.tool": TOOL, "probe.reuse": true };
console.log(`uri-name-route: стенд = ${new URL(BASE).host} | slug=${SLUG} | reuse designId=${DESIGN_ID.slice(0, 8)}… apiVersion=${API_VERSION}`);

async function json(url, opts) {
  const r = await fetch(url, { headers: H, ...opts });
  return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
}

/** Канонический шаблон контента: активный документ с командой в эндпоинте и объявленным Request DTO. */
async function template() {
  const hd = await json(`${BASE}?page=1&pageSize=100`);
  const total = Number(hd.body.total ?? 0);
  let items = Array.isArray(hd.body.items) ? hd.body.items : [];
  let page = 1;
  while (items.length < total && page < 50) {
    page += 1;
    const r = await json(`${BASE}?page=${page}&pageSize=100`);
    const chunk = r.body.items || [];
    if (!chunk.length) break;
    items = items.concat(chunk);
  }
  if (items.length < total) throw new Error(`не дочитано ${items.length} из ${total}`);
  for (const it of items.filter((i) => i.status !== "Deprecated")) {
    const d = await json(`${BASE}/${it.commandApiId ?? it.id}`);
    if ((d.body.requestDtos ?? []).some((x) => x?.name) && (d.body.endpoints ?? []).some((e) => e?.command)) return d.body;
  }
  return null;
}

async function main() {
  if (!H["X-Gravitee-Api-Key"]) { console.error("uri-name-route: нет файла ключа"); return 2; }
  try {
    let id = null;
    let version = null;

    // 1) reuse: ищем наш документ по стабильному designId
    const byDesign = await json(`${BASE}/by-design/${DESIGN_ID}`);
    const existing = (Array.isArray(byDesign.body) ? byDesign.body : []).filter((d) => String(d?.status) !== "Deprecated").sort((a, b) => Number(b.version ?? 0) - Number(a.version ?? 0))[0];

    if (existing) {
      id = existing.commandApiId ?? existing.id;
      version = existing.version;
      if (String(existing.status) === "Published") {
        const revBody = { expectedRevision: Number(existing.revision) };
        const rev = await json(`${BASE}/${id}/revise`, { method: "POST", body: JSON.stringify(revBody) });
        if (!rev.ok) throw new Error(`Revise → ${rev.status}: ${JSON.stringify(rev.body).slice(0, 140)}`);
        version = rev.body.version ?? version;
      }
      console.log(`uri-name-route: reuse существующего id=${String(id).slice(0, 8)} v${version} (status=${existing.status})`);
    } else {
      const src = await template();
      if (!src) throw new Error("нет активного документа с командой в эндпоинте и объявленным Request DTO — шаблон не собрать");
      const dtoName = (src.requestDtos ?? []).find((r) => r?.name).name;
      const cmdName = (src.endpoints ?? []).find((e) => e?.command).command;
      const content = {
        contextName: "probe: uriName route",
        apiVersion: API_VERSION,
        endpoints: [{ method: "POST", uri: `/api/v1/${SLUG}`, command: cmdName, requestDto: dtoName, state: "New" }],
        busEvents: [],
        requestDtos: src.requestDtos ?? [],
        responseDto: src.responseDto,
        sourceFields: { ...MARK },
        uriName: SLUG, // ОБЯЗАТЕЛЬНО в Start: иначе uriName=null и валидатор ждёт путь от contextName
      };
      const started = await json(BASE, { method: "POST", body: JSON.stringify({ ...content, designId: DESIGN_ID }) });
      if (!started.ok && started.status === 409) throw new Error(`пара designId+apiVersion занята (вероятно Deprecated-документ): ${JSON.stringify(started.body?.reasons ?? started.body).slice(0, 180)}. Нужен новый PROBE_SEED (сейчас "${SEED}")`);
      if (!started.ok) throw new Error(`Start → ${started.status}: ${JSON.stringify(started.body).slice(0, 160)}`);
      id = started.body.commandApiId ?? started.body.id ?? started.body.aggregateId;
      version = started.body.version;
      console.log(`uri-name-route: создан id=${String(id).slice(0, 8)} v${version}`);
    }

    // ADR-005: ось конкурентности — revision. Читаем состояние ДО публикации (doc определялся ниже — это была
    // ошибка «Cannot access 'doc' before initialization»); для старого стенда (нет revision) — expectedVersion.
    const pre = await json(`${BASE}/${id}`);
    const pubBody = { expectedRevision: Number(pre.body.revision) };
    const pub = await json(`${BASE}/${id}/publish`, { method: "POST", body: JSON.stringify(pubBody) });
    console.log(`uri-name-route: Publish ${pub.status} status=${pub.body.status ?? "?"} reasons=${JSON.stringify(pub.body.reasons ?? []).slice(0, 120)}`);
    const doc = await json(`${BASE}/${id}`);
    console.log(`uri-name-route: readback uriName=${JSON.stringify(doc.body.uriName ?? null)} | endpoints=${(doc.body.endpoints ?? []).map((e) => e.uri).join(",")}`);

    const spec = await fetch(`${BASE}/${id}/openapi`, { headers: H });
    const text = await spec.text();
    let paths = [];
    try { paths = Object.keys(JSON.parse(text).paths ?? {}); } catch { /* не JSON */ }
    const hasSlug = paths.some((p) => p.includes(`/${SLUG}`));
    console.log(`uri-name-route: openapi ${spec.status} | путей ${paths.length} | содержит «/${SLUG}»: ${hasSlug}${paths.length ? ` | ${paths.slice(0, 3).join(", ")}` : ""}`);

    const published = String(doc.body.status) === "Published";
    if (published && hasSlug) { console.log("uri-name-route: OK — Publish прошёл, маршрут построен по slug (предпросмотр совпал с сервисом)"); return 0; }
    console.log(`uri-name-route: НЕ СОВПАЛО — published=${published}, slug в маршрутах=${hasSlug}`);
    return 1;
  } catch (e) {
    console.error(`uri-name-route: ЗОНД НЕ ВЫПОЛНЕН — ${e.message}`);
    return 2;
  }
}

process.exitCode = await main();
