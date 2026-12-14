#!/usr/bin/env node
/**
 * `npm run snapshot` — обновить демо-данные GitHub Pages из снимка живого реестра BCC (FE-011).
 *
 * Читает:  ../Loop/docs/arch/design/migration/snapshot/bcc-registry.snapshot.json
 *          ( Loop — общее дерево на main; если его нет — ../Loop-fe, свой worktree )
 * Пишет:   src/data/bcc-snapshot.json  — те же документы, что на preview-стенде, БЕЗ ключей и URL стенда.
 *
 * Снимок загружает @AR с preview-стенда (GET-only). Ключа в нём нет; поле `source` содержит URL стенда —
 * он удаляется здесь (критерий FE-011: grep по ts.net в репозитории пуст). Ручное копирование не нужно.
 * Валидация: форма CanvasDetailResponse × count, designId уникальны, id = designId — иначе выход 1.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DMA = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
// Где искать снимки: SNAPSHOT_DIR (override, напр. для CI-фикстур) → ../Loop (общее дерево) → ../Loop-fe (worktree)
// Куда писать: SNAPSHOT_OUT (override для тестов, чтобы не трогать src/data) → src/data/
const LOOP_DIRS = process.env.SNAPSHOT_DIR ? [path.resolve(process.env.SNAPSHOT_DIR)] : [path.resolve(DMA, "..", "Loop"), path.resolve(DMA, "..", "Loop-fe")];
const OUT_DIR = process.env.SNAPSHOT_OUT ? path.resolve(process.env.SNAPSHOT_OUT) : path.resolve(DMA, "src/data");

/** Снимки → файлы данных DMA. Форма каждого — своя (реестр: CanvasDetailResponse; агрегаты: «как есть», 6cca7d9e). */
const SNAPSHOTS = [
  { name: "bcc-registry", file: "docs/arch/design/migration/snapshot/bcc-registry.snapshot.json", out: "src/data/bcc-snapshot.json", kind: "registry" },
  { name: "adc-aggregates", file: "docs/arch/design/migration/snapshot/adc-aggregates.snapshot.json", out: "src/data/adc-snapshot.json", kind: "aggregates" },
  // Остальные три артефакта 03-ddd — ОПЦИОНАЛЬНО, та же форма секций (contextName + sectionNames/sourceText):
  // пока снимков нет, шаг пропускается БЕЗ ошибки (Pages живёт на том, что есть); как только @AR/@LM снимут файлы,
  // `npm run snapshot` подхватит их тем же механизмом и вкладки 3–5 получат материализованные данные, как вкладка 2.
  { name: "command-apis", file: "docs/arch/design/migration/snapshot/command-apis.snapshot.json", out: "src/data/cmd-snapshot.json", kind: "sections", optional: true },
  { name: "query-apis", file: "docs/arch/design/migration/snapshot/query-apis.snapshot.json", out: "src/data/query-snapshot.json", kind: "sections", optional: true },
  { name: "materialized-views", file: "docs/arch/design/migration/snapshot/materialized-views.snapshot.json", out: "src/data/mv-snapshot.json", kind: "sections", optional: true },
];

// ADR-005: поля `version` в контракте больше НЕТ (оси — modelEdition + revision). Поэтому требуется ЛЮБАЯ
// из осей как признак ADR-005-документа; старые снимки с `version` продолжают проходить (обратная совместимость).
const REQUIRED_DOC_FIELDS = ["id", "designId", "name", "status", "inbound", "outbound", "language", "decisions", "assumptions", "relationships"];
const CONCURRENCY_AXIS_FIELDS = ["modelEdition", "revision", "version"];
const REQUIRED_AGG_FIELDS = ["contextName", "aggregateName", "sectionNames", "sourceText"];
/** Форма секций без имени артефакта (Command/Query/MV): достаточно контекста и самих секций. */
const REQUIRED_SECTION_FIELDS = ["contextName", "sectionNames", "sourceText"];
// Домены, которых не должно быть в данных: ts.net — туннели стендов; stand.invalid — ПЛЕЙСХОЛДЕР
// для тестов (зарезервированный TLD), чтобы фикстуры не светили реальную топологию.
const FORBIDDEN_HOSTS = [/ts\.net/i, /stand\.invalid/i];

const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);

let failed = false;
for (const spec of SNAPSHOTS) {
  const src = LOOP_DIRS.map((d) => path.resolve(d, spec.file)).find((p) => fs.existsSync(p));
  if (!src) {
    if (spec.optional) {
      console.log(`snapshot[${spec.name}]: пропущен — файла нет (${spec.file}); необязательный снимок`);
      continue;
    }
    console.error(`snapshot[${spec.name}]: файл снимка не найден ни в ${LOOP_DIRS.map((d) => path.basename(d)).join(", ")}`);
    failed = true;
    continue;
  }
  const snap = JSON.parse(fs.readFileSync(src, "utf8"));
  const errors = [];
  const items = Array.isArray(snap.items) ? snap.items : null;

  if (!items) errors.push("items: ожидался массив");
  if (snap.count !== (items || []).length) errors.push(`count (${snap.count}) ≠ items.length (${(items || []).length})`);

  if (spec.kind === "registry") {
    // контракт 4-query-api §3: CanvasDetailResponse; id = designId; designId уникальны
    const seen = new Set();
    (items || []).forEach((d, i) => {
      for (const k of REQUIRED_DOC_FIELDS) if (!(k in d)) errors.push(`items[${i}] (${d?.name ?? "?"}): нет поля ${k}`);
      if (!CONCURRENCY_AXIS_FIELDS.some((k) => k in d)) {
        errors.push(`items[${i}] (${d?.name ?? "?"}): нет ни modelEdition/revision, ни version — не понять оси конкуренции`);
      }
      if (d.id !== d.designId) errors.push(`items[${i}] (${d.name}): id ≠ designId`);
      if (seen.has(d.designId)) errors.push(`items[${i}] (${d.name}): duplicate designId ${d.designId}`);
      seen.add(d.designId);
      if (d.sourceFields === null) errors.push(`items[${i}] (${d.name}): sourceFields null (контракт: null — нет)`);
      // FE-013 (канон @AR 3da21864): project ∈ {XDiary, Chat, null}; subdomain — string|null, ≤120
      // БЕЛЫЙ СПИСОК ПРОЕКТОВ УБРАН (@LM c74483bf): в реестре уже пять проектов (XDiary, Chat, DTF, EShop,
      // CreditBank), и жёсткий список отверг бы легальный BCC-снимок на 52. Проверяем ФОРМУ, а не перечень:
      // project — непустая строка ≤40 либо null. Перечень проектов — данные реестра, а не константа клиента.
      if ("project" in d && d.project !== null && (typeof d.project !== "string" || d.project.trim() === "" || d.project.length > 40)) errors.push(`items[${i}] (${d.name}): project должен быть непустой строкой ≤40 либо null`);
      if ("subdomain" in d && d.subdomain !== null && (typeof d.subdomain !== "string" || d.subdomain.length > 120)) errors.push(`items[${i}] (${d.name}): subdomain должен быть string|null, ≤120`);
      // ADR-002 (@AR dadc8c4): verification — null (не проверялся) либо object; заполняется ТОЛЬКО проверкой, ничем не подставляем.
      if ("verification" in d && d.verification !== null) {
        const v = d.verification;
        const okObject = typeof v === "object" && !Array.isArray(v) && ["consistent", "drift", "unverifiable"].includes(v?.result);
        if (!okObject) errors.push(`items[${i}] (${d.name}): verification должен быть null либо object с result ∈ {consistent, drift, unverifiable}`);
      }
    });
  } else if (spec.kind === "sections") {
    // Command/Query/MV из 03-ddd: те же правила «как есть», но без имени артефакта агрегата
    (items || []).forEach((a, i) => {
      for (const k of REQUIRED_SECTION_FIELDS) if (!(k in a)) errors.push(`items[${i}] (${a?.contextName ?? "?"}): нет поля ${k}`);
      const sections = a.sectionNames || [];
      for (const s of sections) if (!(s in (a.sourceText || {}))) errors.push(`items[${i}] (${a.contextName}): секция «${s}» есть в sectionNames, нет в sourceText`);
      if (!String(a.contextName ?? "").trim()) errors.push(`items[${i}]: пустой contextName`);
    });
  } else {
    // «как есть» (6cca7d9e): секции в sourceText, каноническую структуру подтверждает человек — не выдумываем
    (items || []).forEach((a, i) => {
      for (const k of REQUIRED_AGG_FIELDS) if (!(k in a)) errors.push(`items[${i}] (${a?.contextDir ?? "?"}): нет поля ${k}`);
      const sections = a.sectionNames || [];
      // sourceText бывает картой секций (03-ddd) и одной строкой markdown (снимок из живого реестра, @DO e76cfa8)
      const asText = typeof a.sourceText === "string" ? a.sourceText : null;
      for (const s of sections) {
        if (asText) {
          if (!asText.includes(s)) errors.push(`items[${i}] (${a.aggregateName}): секция «${s}» объявлена, но не найдена в тексте`);
        } else if (!(s in (a.sourceText || {}))) {
          errors.push(`items[${i}] (${a.aggregateName}): секция «${s}» есть в sectionNames, нет в sourceText`);
        }
      }
      if (!a.aggregateName || !String(a.aggregateName).trim()) errors.push(`items[${i}] (${a.contextName}): пустое aggregateName`);
    });
  }

  // URL стенда и ключи не должны попадать в репозиторий.
  // Ключ ищем как ЗНАЧЕНИЕ, похожее на секрет (длинная случайная строка после apiKey/token/authorization),
  // а не как упоминание слова: в канвасах домена «apiKey» — имя поля Garmin Gateway (текст, не секрет).
  delete snap.source;
  // stale — пометка @AR «снят ДО …» (@LM 23b5d075, @AR d49b4287). Норма: НЕ переносить молча.
  // Разбор идёт в самих данные отдельным полем с ОГРАНЧЕННОЙ формой (reason, since) — реестр
  // показывает метку «снимок устарел · <причина>», владелец не принимает старые статусы за актуальные.
  // Из items ничего не вычитываем; после пересъёма @DO (stale удалён) метка исчезает сама.
  // Служебная причина (имена прогонов, SHA, инструменты, роли) — внутренняя кухня петли: на Pages не идёт.
  // В данных только машиночитаемый флаг {stale:true, since}; полная причина — в console.warn (консоль разработчика).
  const staleSrc = snap.stale && typeof snap.stale === "object" ? snap.stale : null;
  const staleNote = staleSrc ? { stale: true, since: String(staleSrc.since ?? "").slice(0, 40) } : null;
  delete snap.stale;
  if (staleNote) {
    console.warn(`snapshot[${spec.name}]: ВНИМАНИЕ — снимок устарел (${String(staleSrc.reason ?? "причина не указана")}). Реестр покажет метку «снимок устарел»; причина в данные не переносится. Переснимите (@DO, b7a77f67).`);
  }
  const cleaned = JSON.stringify(snap);
  const leaks = FORBIDDEN_HOSTS.flatMap((re) => cleaned.match(re) || []);
  if (leaks.length) errors.push(`в снимке остался URL стенда (${leaks.length} вхождений: ${[...new Set(leaks)].join(", ")})`);
  // Ключ ищем как ЗНАЧЕНИЕ (длинная случайная строка после apiKey/token/authorization), а не упоминание слова:
  // в канвасах домена «apiKey» — имя поля Garmin Gateway (текст, не секрет). Проверяем по исходному объекту,
  // а не по JSON-строке: в stringify кавычки экранированы (\"), и regex по строке пропускает секреты.
  const SECRET_RE = /(api[-_]?key|token|authorization|secret|password)["']?\s*[:=]\s*["']?([A-Za-z0-9_.-]{16,})["']?/gi;
  const secretLike = [];
  (function walk(v) {
    if (typeof v === "string") {
      const m = v.match(SECRET_RE);
      if (m) secretLike.push(...m);
    } else if (v && typeof v === "object") Object.values(v).forEach(walk);
  })(snap);
  if (secretLike.length) errors.push(`в снимке найдено значение, похожее на секрет (${secretLike.length}): ${secretLike[0].replace(/[:=].*/, ": ***")}`);

  if (errors.length) {
    console.error(`snapshot[${spec.name}]: отклонён (${src}):\n  - ${errors.join("\n  - ")}`);
    failed = true;
    continue;
  }

  const out = path.resolve(OUT_DIR, path.basename(spec.out));
  // ЗАЩИТА ОТ ОТКАТА (@DO e8d64254): источник в Loop может оказаться СТАРЕЕ того, что уже в DMA
  // (так и было: bcc-registry.snapshot.json — 21 запись от 10.12 против 52 в репозитории). Молча
  // перезаписывать витрину старым снимком нельзя: это ровно тот класс «владелец видит устаревшие данные».
  if (fs.existsSync(out)) {
    try {
      const prev = JSON.parse(fs.readFileSync(out, "utf8"));
      const prevCount = Array.isArray(prev?.items) ? prev.items.length : 0;
      if (items.length < prevCount) {
        console.error(
          `snapshot[${spec.name}]: ПРОПУЩЕН — источник устарел (${items.length} < ${prevCount} в ${path.basename(out)}); ` +
            `обновите снимок в Loop или запустите с FORCE_SNAPSHOT_DOWNGRADE=1`
        );
        if (process.env.FORCE_SNAPSHOT_DOWNGRADE !== "1") continue;
      }
    } catch {
      /* старый файл не читается — перезапишем */
    }
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const payload = { ...snap, ...(staleNote ? { stale: staleNote } : {}), generatedFrom: path.basename(src) };
  fs.writeFileSync(out, JSON.stringify(stable(payload)) + "\n", "utf8");
  console.log(`snapshot[${spec.name}]: ${items.length} → ${path.relative(DMA, out) || out} (fetchedAt ${snap.fetchedAt}, URL стенда удалён, ключей нет)`);
}
process.exit(failed ? 1 : 0);
