/**
 * Разбор снимка агрегатов 03-ddd (материализованное представление `src/data/adc-snapshot.json`)
 * в ФОРМУ агрегата `initAgg()` — чтобы вкладка 2 показывала РЕДАКТИРУЕМЫЙ агрегат выбранного
 * контекста, а не пустую форму и не «простыню текста».
 *
 * Принцип (владелец 2026-12-10, «редактируемый по части деталей»): секции документа 03-ddd
 * раскладываются по ОДНОИМЁННЫМ секциям канваса (Name → name/createdWhen/endsWhen,
 * State Transitions → transitions, Enforced Invariants → invariants, Corrective Policies → policies,
 * Handled Commands → commands, Created Events → events, Throughput/Size → свободный текст как есть).
 * Ничего не додумываем: колонки таблиц документа переносятся дословно, пояснительный текст секций,
 * для которого в форме нет поля, сохраняется в `_snapshotNotes` (в форму не подмешивается).
 *
 * Что этот разбор НЕ делает: не восстанавливает структуру, которой в документе нет (например
 * `changedVo` событий, если в таблице только «Метод | Событие»), не переносит markdown-разметку в поля.
 */
import adcSnapshot from "../data/adc-snapshot.json";

const SECTION_PATTERNS = {
  name: /^\s*1\./,
  description: /^\s*2\./,
  transitions: /^\s*3\./,
  invariants: /^\s*4\./,
  policies: /^\s*5\./,
  commands: /^\s*6\./,
  events: /^\s*7\./,
  throughput: /^\s*8\./,
  size: /^\s*9\./,
};

/**
 * Нормализация агрегата: `sourceText` бывает ДВУХ форматов — карта «имя секции → текст» (снимок 03-ddd)
 * и одна строка markdown (снимок из живого реестра, @DO e76cfa8). Приводим к карте: режем по заголовкам
 * `## `; если заголовков нет — кладём весь текст под первую известную секцию.
 */
export function normalizeAggregate(aggregate) {
  if (!aggregate) return aggregate;
  const st = aggregate.sourceText;
  if (!st || typeof st !== "string") return aggregate;
  const sections = {};
  const parts = st.split(/\r?\n(?=##\s+)/);
  for (const part of parts) {
    const m = part.match(/^##\s+(.+)\r?\n([\s\S]*)$/);
    if (m) sections[m[1].trim()] = m[2].trim();
  }
  const names = Object.keys(sections);
  return {
    ...aggregate,
    sourceText: names.length ? sections : { [aggregate.sectionNames?.[0] ?? "1. Name (Имя)"]: String(st).trim() },
    sectionNames: names.length ? names : aggregate.sectionNames ?? [],
  };
}
/** Текст секции по её номеру («3. State Transitions»); подписи секций в разных документах различаются. */
export function sectionOf(aggregate, key) {
  const agg = normalizeAggregate(aggregate);
  const names = agg?.sectionNames ?? [];
  const name = names.find((n) => SECTION_PATTERNS[key].test(n));
  return name ? String(agg.sourceText?.[name] ?? "") : "";
}

/** Все markdown-таблицы секции: секция может содержать несколько таблиц подряд через пустую строку. */
export function tablesOf(text) {
  const plain = (s) =>
    String(s ?? "")
      .replace(/\*\*/g, "")
      .replace(/`/g, "")
      .trim();
  const out = [];
  let cur = [];
  const flush = () => {
    if (cur.length >= 2) out.push(cur); // одна строка — только заголовок, это не таблица
    cur = [];
  };
  for (const line of String(text ?? "").split("\n")) {
    const t = line.trim();
    if (!t.startsWith("|")) {
      flush();
      continue;
    }
    const cells = t.replace(/^\|/, "").replace(/\|$/, "").split("|").map(plain);
    if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === "")) continue; // строка-разделитель
    cur.push(cells);
  }
  flush();
  return out;
}

/** Первая таблица секции (совместимость и самый частый случай). */
export function tableOf(text) {
  const [first] = tablesOf(text);
  return first ?? [];
}

/** Таблица с нужным заголовком: секции 03-ddd содержат по 2–3 таблицы разного смысла. */
function pickTable(text, needHeaders) {
  for (const t of tablesOf(text)) {
    const head = t[0].map((h) => h.toLowerCase());
    if (needHeaders(head)) return t;
  }
  return [];
}

/** Строки «- **Подпись:** значение» → { подпись: значение }. */
function labeledBullets(text) {
  const out = {};
  for (const line of String(text ?? "").split("\n")) {
    const m = line.trim().match(/^[-*]\s*\*\*(.+?):\*\*\s*(.*)$/);
    if (m) out[m[1].trim().toLowerCase()] = m[2].trim();
  }
  return out;
}

/** Абзацы секции без таблиц и без блоков `- **...:** ...` (для `description`). */
function proseOf(text) {
  return String(text ?? "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("|") && !/^[-*]\s*\*\*/.test(l.trim()))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const clean = (v) =>
  String(v ?? "")
    .replace(/^[*_`]+|[*_`]+$/g, "")
    .trim();
const collapse = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const isDash = (v) => /^[—–-]$/.test(collapse(v));
/** «— (не удаляется).» → «(не удаляется).»: ведущий прочерк документа снимаем, текст сохраняем как есть. */
const withoutLeadingDash = (v) => {
  const t = collapse(v).replace(/^[—–-]\s*/, "");
  return /^[().,;]*$/.test(t) ? "" : t;
};

/** Метаданные имени: «Message (Сообщение).» → без завершающей точки. */
function nameMeta(aggregate) {
  const bullets = labeledBullets(sectionOf(aggregate, "name"));
  const name = clean(bullets["имя"] ?? bullets["name"] ?? aggregate.aggregateName ?? "").replace(/\.$/, "");
  const created = clean(bullets["создаётся когда"] ?? bullets["создается когда"] ?? "");
  const ends = clean(bullets["завершается когда"] ?? "");
  return {
    name,
    createdWhen: isDash(created) ? "" : withoutLeadingDash(created),
    endsWhen: isDash(ends) ? "" : withoutLeadingDash(ends),
  };
}

/** Значения (VO) из таблицы состава: группируем по первой колонке (имя сущности/VO). */
function valueObjectsOf(aggregate) {
  const sec = sectionOf(aggregate, "description");
  // таблица состава: заголовок обязан иметь столбец «Атрибут»/attr — иначе это другая таблица секции
  const rows = pickTable(sec, (h) => h.some((x) => x.startsWith("атрибут") || x.includes("attr")));
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.toLowerCase());
  const iName = head.findIndex((h) => h.includes("name") || h.includes("имя"));
  const iAttr = head.findIndex((h) => h.startsWith("атрибут") || h.includes("attr"));
  const iType = head.findIndex((h) => h.startsWith("тип") || h.includes("type"));
  // (а) таблица состава со столбцом имени (Message): группируем атрибуты по сущности/VO
  if (iName >= 0 && iAttr >= 0) {
    const byName = new Map();
    for (const r of rows.slice(1)) {
      const nm = clean(r[iName]);
      if (!nm) continue;
      if (!byName.has(nm)) byName.set(nm, []);
      const attr = clean(r[iAttr]);
      const type = iType >= 0 ? clean(r[iType]) : "";
      if (attr) byName.get(nm).push(type ? `${attr}: ${type}` : attr);
    }
    return [...byName.entries()].map(([nm, props], i) => ({
      _id: `vo-${i}`,
      name: nm,
      // атрибуты структурно (карточки + модальное окно), текст props — производный для sourceProps
      attributes: props.map((p, k) => {
        const [n, tp] = String(p).split(/:\s*/, 2);
        return { _id: `vo-${i}a-${k}`, name: String(n).trim(), type: String(tp ?? "").trim() };
      }),
      props: props.join(", "),
      // «корень» помечается в документе как (AR) — не выдумываем: метка переносится как есть
      isRoot: /\(ar\)|aggregate root|корень/i.test(nm) ? "Да" : "Нет",
    }));
  }
  // (б) таблица атрибутов без столбца имени (Partner, AppleImport): строка = атрибут корня
  if (iAttr >= 0 && iType >= 0) {
    const out = rows.slice(1)
      .map((r) => ({ attr: clean(r[iAttr]), type: clean(r[iType]) }))
      .filter((x) => x.attr);
    if (out.length) {
      return out.map((x, i) => ({
        _id: `vo-${i}`,
        name: x.attr,
        props: x.type,
        isRoot: /^root\./i.test(x.attr) ? "Да" : "Нет",
      }));
    }
  }
  // (в) список «Объект-значения / Value Objects»: строки `- **Имя**: свойства`
  const start = sec.search(/(value objects|объект-значения|сущность)/i);
  if (start >= 0) {
    const bullets = [];
    for (const line of sec.slice(start).split("\n")) {
      const m = line.trim().match(/^[-*]\s+\*\*(.+?)\*\*\s*[:—-]\s*(.*)$/);
      if (m) bullets.push({ name: clean(m[1]), props: clean(m[2]) });
      else if (bullets.length && /^\S/.test(line.trim()) && !line.trim().startsWith("-")) break; // список кончился
    }
    if (bullets.length) return bullets.map((b, i) => ({ _id: `vo-${i}`, name: b.name, props: b.props, isRoot: "Нет" }));
  }
  return [];
}

function transitionsOf(aggregate) {
  const sec = sectionOf(aggregate, "transitions");
  const rows = pickTable(sec, (h) => h.some((x) => x.startsWith("из")) && h.some((x) => x === "в" || x.startsWith("в ")));
  if (rows.length) {
    const head = rows[0].map((h) => h.toLowerCase());
    const iFrom = head.findIndex((h) => h === "из" || h.startsWith("из"));
    const iTo = head.findIndex((h) => h === "в" || h.startsWith("в "));
    if (iFrom >= 0 && iTo >= 0) {
      const iCmd = 0; // «Переход (метод)» — первая колонка документа
      return rows.slice(1).map((r, i) => ({
        _id: `tr-${i}`,
        from: clean(r[iFrom]),
        command: clean(r[iCmd]),
        to: clean(r[iTo]),
      }));
    }
  }
  // Формат «A → [Command] → B» (код-блок или строка): переносим как есть, без домыслов
  const arrows = [];
  for (const line of sec.split("\n")) {
    const t = line.replace(/`/g, "").trim();
    const m = t.match(/^(.+?)\s*→\s*\[([^\]]+)\]\s*→\s*(.+)$/) || t.match(/^(.+?)\s*→\s*\[([^\]]+)\]\s*$/);
    if (m) arrows.push({ from: clean(m[1]), command: clean(m[2]), to: m[3] ? clean(m[3]) : "" });
  }
  return arrows.map((a, i) => ({ _id: `tr-${i}`, ...a }));
}

function invariantsOf(aggregate) {
  const rows = pickTable(sectionOf(aggregate, "invariants"), (h) => h.some((x) => x.includes("инвариант")));
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.toLowerCase());
  const iInv = head.findIndex((h) => h.includes("инвариант"));
  if (iInv < 0) return [];
  const iCheck = head.findIndex((h) => h.includes("проверка"));
  const iNum = head.findIndex((h) => h === "#");
  return rows.slice(1).map((r, i) => {
    const inv = clean(r[iInv]);
    const check = iCheck >= 0 ? clean(r[iCheck]) : "";
    const num = iNum >= 0 ? clean(r[iNum]) : "";
    return { _id: `in-${i}`, text: [num && `${num}.`, inv, check && `(${check})`].filter(Boolean).join(" ") };
  });
}

function policiesOf(aggregate) {
  const rows = pickTable(sectionOf(aggregate, "policies"), (h) => h.some((x) => x.includes("политика")));
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.toLowerCase());
  const iPol = head.findIndex((h) => h.includes("политика"));
  if (iPol < 0) return [];
  const iTrig = head.findIndex((h) => h.includes("триггер"));
  const iAct = head.findIndex((h) => h.includes("действие"));
  return rows.slice(1).map((r, i) => {
    const pol = clean(r[iPol]);
    const trig = iTrig >= 0 ? clean(r[iTrig]) : "";
    const act = iAct >= 0 ? clean(r[iAct]) : "";
    return { _id: `pol-${i}`, text: `${pol}${trig ? ` — триггер: ${trig};` : ""}${act ? ` действие: ${act}` : ""}`.trim() };
  });
}

/** «SendMessage(product, role, to, text, attachments?)» → { name, args }. */
function methodOf(cell) {
  const t = clean(cell);
  const m = t.match(/^([^(]+)\(([^)]*)\)\s*$/);
  if (!m) return { name: t, args: "" };
  return { name: clean(m[1]), args: m[2].split(",").map((s) => clean(s)).filter(Boolean).join(", ") };
}

function commandsOf(aggregate) {
  const rows = pickTable(sectionOf(aggregate, "commands"), (h) => h.some((x) => x.includes("метод") || x.includes("команд")));
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.toLowerCase());
  const iMethod = head.findIndex((h) => h.includes("метод") || h.includes("команд"));
  if (iMethod < 0) return [];
  const iPurpose = head.findIndex((h) => h.includes("назначение") || h.includes("описание"));
  return rows.slice(1).map((r, i) => {
    const { name, args } = methodOf(r[iMethod]);
    const purpose = iPurpose >= 0 ? clean(r[iPurpose]) : "";
    // «Входные VO» — это ИМЕНА объявленных Value Objects, а не аргументы метода: подставлять аргументы
    // нельзя (сервис отвечает «undeclared VO 'product'»). Аргументы сохраняем текстом в описании — не теряем.
    return { _id: `cmd-${i}`, name, inputVo: "", description: args ? `${purpose}${purpose ? " — " : ""}аргументы: ${args}` : purpose };
  });
}

function eventsOf(aggregate) {
  const sec = sectionOf(aggregate, "events");
  const rows = pickTable(sec, (h) => h.some((x) => x.includes("событие") && !x.includes("метод")));
  if (rows.length) {
    const head = rows[0].map((h) => h.toLowerCase());
    const iEvent = head.findIndex((h) => h.includes("событие") && !h.includes("метод"));
    const iMethod = head.findIndex((h) => h.includes("метод") || h.includes("команд"));
    if (iEvent >= 0) {
      return rows.slice(1).map((r, i) => ({
        _id: `ev-${i}`,
        name: clean(r[iEvent]),
        changedVo: "", // в документе этого столбца нет — не выдумываем
        when: iMethod >= 0 && clean(r[iMethod]) ? `После ${clean(r[iMethod])}` : "",
      }));
    }
  }
  // Формат-список: `EventA`, `EventB` — имена событий; порядок сохраняем, «когда» не выдумываем
  const names = [];
  const re = /`([A-Z][A-Za-z0-9]+)`|\b([A-Z][a-z]+(?:[A-Z][A-Za-z0-9]+)+)\b/g;
  let m;
  while ((m = re.exec(sec))) {
    const nm = m[1] ?? m[2];
    if (nm && !names.includes(nm)) names.push(nm);
  }
  return names.map((nm, i) => ({ _id: `ev-${i}`, name: nm, changedVo: "", when: "" }));
}

/** Секция 8/9 — свободный текст документа; переносим как есть (никаких подстановок). */
const freeText = (aggregate, key) => collapse(sectionOf(aggregate, key));

/**
 * Агрегат из снимка → состояние формы `initAgg()`.
 * `_fromSnapshot`/`_origin` — провенанс для экрана (плашка «источник: снимок 03-ddd»).
 */
export function aggStateFromSnapshot(aggregate) {
  if (!aggregate) return null;
  const meta = nameMeta(aggregate);
  const notes = [
    ["2. Description", proseOf(sectionOf(aggregate, "description"))],
    ["3. State Transitions", proseOf(sectionOf(aggregate, "transitions"))],
    ["4. Enforced Invariants", proseOf(sectionOf(aggregate, "invariants"))],
    ["5. Corrective Policies", proseOf(sectionOf(aggregate, "policies"))],
    ["6. Handled Commands", proseOf(sectionOf(aggregate, "commands"))],
    ["7. Created Events", proseOf(sectionOf(aggregate, "events"))],
  ]
    .filter(([, text]) => text)
    .map(([section, text]) => ({ section, text }));
  return {
    _fromSnapshot: true,
    _origin: `${aggregate.contextDir ?? ""}${aggregate.contextDir ? ": " : ""}${aggregate.aggregateName ?? ""}`,
    _aggregateKey: aggregate.aggregateName ?? "",
    _snapshotNotes: notes,
    name: meta.name,
    createdWhen: meta.createdWhen,
    endsWhen: meta.endsWhen,
    description: proseOf(sectionOf(aggregate, "description")),
    valueObjects: valueObjectsOf(aggregate),
    transitions: transitionsOf(aggregate),
    invariants: invariantsOf(aggregate),
    policies: policiesOf(aggregate),
    commands: commandsOf(aggregate),
    events: eventsOf(aggregate),
    tps: freeText(aggregate, "throughput"),
    concurrency: "",
    onePerClient: "",
    eventsPerLife: freeText(aggregate, "size"),
    lifetime: "",
    snapshots: "",
  };
}

/* ── Доступ по контексту ───────────────────────────────────────── */

const items = Array.isArray(adcSnapshot?.items) ? adcSnapshot.items : [];

/**
 * ВСЕ агрегаты снимка, сгруппированные по проекту (@LM fb24d3e2, @AR 3db00ff2).
 * Нужно, чтобы витрина показывала агрегаты по проектам («DTF: 5»), а не только агрегаты выбранного контекста:
 * в режиме снимка агрегаты DTF иначе не видны вообще, пока не совпадёт имя контекста.
 * Группа «Проект не указан» — честная: у старых записей поля нет.
 */
export function snapshotAggregatesByProject() {
  const byProject = new Map();
  for (const raw of items) {
    const a = normalizeAggregate(raw);
    const key = (a.project ?? "").trim() || "";
    if (!byProject.has(key)) byProject.set(key, []);
    byProject.get(key).push(a);
  }
  return [...byProject.entries()]
    .map(([key, list]) => ({ key, title: key || "Проект не указан", items: list }))
    .sort((a, b) => (a.key === "" ? 1 : b.key === "" ? -1 : a.key.localeCompare(b.key)));
}

/** Плоский список всех агрегатов снимка (для селектора с группировкой по проекту). */
/** Метаданные снимка ADC для бейджа: время, число агрегатов, раскладка по проектам (@LM 8d6d642a). */
export function adcSnapshotMeta() {
  const list = Array.isArray(adcSnapshot?.items) ? adcSnapshot.items : [];
  const byProject = {};
  for (const raw of list) {
    const a = normalizeAggregate(raw);
    const key = (a.project ?? "").trim() || "не указан";
    byProject[key] = (byProject[key] ?? 0) + 1;
  }
  return { fetchedAt: adcSnapshot?.fetchedAt ?? "", count: list.length, byProject };
}
export function allSnapshotAggregates() {
  return items.map(normalizeAggregate);
}
/** Имя контекста реестра → агрегаты снимка. Сравнение по точному имени, затем по первому сегменту. */
export function snapshotAggregatesOf(contextName) {
  return aggregatesOfContext(items, contextName);
}

/**
 * Тот же разбор, но по ПЕРЕДАННОМУ набору агрегатов. Нужен тестам: снимок ADC периодически пересобирается
 * (@DO e76cfa8 — уже живые документы без разделов 03-ddd), а правила разбора обязаны проверяться на
 * фиксированной фикстуре, а не на «сегодняшнем файле».
 */
export function aggregatesOfContext(sourceItems, contextName) {
  const list = Array.isArray(sourceItems) ? sourceItems : [];
  const ctx = collapse(contextName);
  if (!ctx) return [];
  const exact = list.filter((a) => collapse(a.contextName) === ctx).map(normalizeAggregate);
  if (exact.length) return exact;
  // реестр может нести уточнение («… — чат-канал»), документ 03-ddd — короче; сверяем по началу строки
  const head = ctx.split(/[—(]/)[0].trim().toLowerCase();
  if (!head) return [];
  return list.filter((a) => collapse(a.contextName).toLowerCase().startsWith(head)).map(normalizeAggregate);
}

/** Состояние формы для первого агрегата контекста (или null, если в снимке агрегатов нет). */
export function firstSnapshotAggState(contextName) {
  const [first] = snapshotAggregatesOf(contextName);
  return first ? aggStateFromSnapshot(first) : null;
}
