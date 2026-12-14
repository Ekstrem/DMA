// refresh-snapshot-live — обновить демо-снимок DMA из ЖИВОГО реестра (Pages работает без ключа, поэтому
// пользователь видит ровно то, что лежит в src/data/bcc-snapshot.json).
//
// ПОЧЕМУ ПОЯВИЛСЯ (@AR cc7f8a88): владелец не видел банк и шоп в списке. Причина — не пагинация (живой API
// отдаёт 104 документа, дочитывание работает), а УСТАРЕВШИЙ СНИМОК: в src/data/bcc-snapshot.json было 21
// документ (DTF 5 + Chat 5 + XDiary 11), CreditBank/EShop отсутствовали вовсе.
//
// Что делает: дочитывает список до total, затем detail по каждому id (форма CanvasDetailResponse, как в
// snapshot.mjs), валидирует (id = designId, уникальность, типы project/subdomain/verification), вычищает
// URL стенда и любые значения, похожие на секреты, и пишет src/data/bcc-snapshot.json.
//
// Коды: 0 — снимок обновлён; 1 — снимок отклонён (валидация/секрет/URL); 2 — не смог прочитать реестр.
import fs from "node:fs";
import path from "node:path";

const KEY_FILE = (process.env.BCC_API_KEY_FILE || process.env.BCC_API_KEY || "").trim();
if (!KEY_FILE) { console.error("НЕ ПРОВЕРЕНО: BCC_API_KEY_FILE/BCC_API_KEY не задан — ключ берётся только из окружения"); process.exit(2); }
import { resolveSnapshotSource, failTarget } from "./lib/target.mjs";
// это ЧТЕНИЕ реестра для снимка витрины (не проба): продуктовый источник допустим только с SNAPSHOT_ALLOW_PROD=1
const HOST = (() => { try { return resolveSnapshotSource("LIVE_HOST"); } catch (e) { failTarget(e); } })();;
const BASE = `${HOST}/api/v1/bounded-contexts`;
const OUT = process.env.SNAPSHOT_OUT || path.resolve("src/data/bcc-snapshot.json");

if (!fs.existsSync(KEY_FILE)) { console.error("refresh-snapshot-live: нет файла ключа"); process.exitCode = 2; }
else {
  const KEY = fs.readFileSync(KEY_FILE, "utf8").trim();
  const H = { Accept: "application/json", "X-Gravitee-Api-Key": KEY };
  const get = async (q = "") => {
    const r = await fetch(`${BASE}${q}`, { headers: H });
    if (!r.ok) throw new Error(`HTTP ${r.status} на ${q || "/"}`);
    return r.json();
  };
  try {
    // 1) список: дочитываем до total (реестр больше одной страницы)
    const first = await get("?page=1&pageSize=100");
    const total = Number(first.total ?? 0);
    let list = Array.isArray(first.items) ? first.items : [];
    let page = 1;
    while (list.length < total && page < 50) {
      page += 1;
      const next = await get(`?page=${page}&pageSize=100`);
      const chunk = Array.isArray(next.items) ? next.items : [];
      if (!chunk.length) break;
      list = list.concat(chunk);
    }
    if (list.length < total) throw new Error(`не дочитано ${list.length} из ${total}`);

    // 2) detail по каждому документу (снимок хранит полные документы, как отдаёт стенд)
    const items = [];
    for (const it of list) {
      const id = it.id ?? it.materializedViewId ?? it.commandApiId;
      const d = await get(`/${encodeURIComponent(id)}`);
      delete d.source; // URL стенда в репозиторий не идёт
      // project/subdomain: detail их на верхнем уровне не отдаёт (они в sourceFields), а список отдаёт —
      // берём из списка, иначе из sourceFields. Без этого группировка витрины схлопнулась бы в «не указан»
      // (именно так снимок и терял банк/шоп: 104 документа одним безымянным проектом).
      const sf = d.sourceFields ?? {};
      const project = it.project ?? sf.project ?? null;
      const subdomain = it.subdomain ?? sf.subdomain ?? null;
      // project/subdomain пишем ВСЕГДА (null допустим): иначе потребитель вынужден различать «нет поля» и
      // «проект не указан», а группировка на этом уже спотыкалась. Страж формата требует ключ у каждого документа.
      items.push({ ...d, project: project ?? null, subdomain: subdomain ?? null });
    }

    // 3) валидация формы и запрет секретов/URL стенда
    const errors = [];
    const seen = new Set();
    items.forEach((d, i) => {
      if (d.id !== d.designId) errors.push(`items[${i}] (${d.name}): id ≠ designId`);
      if (seen.has(d.designId)) errors.push(`items[${i}] (${d.name}): duplicate designId`);
      seen.add(d.designId);
      for (const k of ["id", "designId", "name", "status"]) if (!(k in d)) errors.push(`items[${i}]: нет поля ${k}`);
      if ("project" in d && d.project !== null && typeof d.project !== "string") errors.push(`items[${i}] (${d.name}): project не строка`);
      if ("subdomain" in d && d.subdomain !== null && (typeof d.subdomain !== "string" || d.subdomain.length > 120)) errors.push(`items[${i}] (${d.name}): subdomain не строка ≤120`);
      if ("verification" in d && d.verification !== null) {
        const v = d.verification;
        const ok = typeof v === "object" && !Array.isArray(v) && ["consistent", "drift", "unverifiable"].includes(v?.result);
        if (!ok) errors.push(`items[${i}] (${d.name}): verification не null и не ожидаемый объект`);
      }
    });
    const text = JSON.stringify(items);
    if (/ts\.net/i.test(text)) errors.push("в данных остался URL стенда (ts.net)");
    const SECRET_RE = /(api[-_]?key|token|authorization|secret|password)["']?\s*[:=]\s*["']?([A-Za-z0-9_.-]{16,})["']?/gi;
    if (SECRET_RE.test(text)) errors.push("в данных найдено значение, похожее на секрет");

    if (errors.length) {
      console.error(`refresh-snapshot-live: снимок ОТКЛОНЁН:\n  - ${errors.slice(0, 10).join("\n  - ")}`);
      process.exitCode = 1;
    } else {
      const byProject = {};
      for (const it of items) byProject[it.project ?? "(не указан)"] = (byProject[it.project ?? "(не указан)"] ?? 0) + 1;
      const payload = {
        fetchedAt: new Date().toISOString(),
        count: items.length,
        total: items.length,
        items,
        generatedFrom: "живой реестр GET /api/v1/bounded-contexts (все страницы) + detail по каждому документу",
        byProject,
      };
      fs.mkdirSync(path.dirname(OUT), { recursive: true });
      fs.writeFileSync(OUT, JSON.stringify(payload, null, 0) + "\n", "utf8");
      console.log(`refresh-snapshot-live: ${items.length} документов → ${path.relative(process.cwd(), OUT)}`);
      console.log(`  по проектам: ${JSON.stringify(byProject)}`);
      process.exitCode = 0;
    }
  } catch (e) {
    console.error(`refresh-snapshot-live: НЕ ПРОВЕРЕНО — ${e.message}`);
    process.exitCode = 2;
  }
}
