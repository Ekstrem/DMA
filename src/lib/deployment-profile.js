/**
 * Профили развёртывания (вкладка 6) — данные и правила.
 *
 * Источник: презентация `DigiTFactory_Microservice_Platform.pdf` (слайд «4 Профиля развёртывания» +
 * четыре слайда профилей) и отчёт `4-configurations-profiles-report.md`.
 *
 * Правки владельца 2026-12-14:
 *  - название: «Профиль развёртывания» (не «Профиль»);
 *  - символы профилей — из презентации (см. `assets/profiles/*.png`), без самодельных схем;
 *  - язык: Rust, .NET, Go, Kotlin;
 *  - брокер «Postgres», а не «Postgres Outbox» (такого компонента у нас нет);
 *  - описание профиля — то, что на слайде профиля (сценарий применения), а не лимиты Kubernetes.
 */

/**
 * КЛАССИФИКАЦИЯ ПРАВОК ПРОФИЛЯ — решение @AR (AR-004, `0-deployment-profile-contract.md`, Loop 4842873):
 * правка `profile`/`language`/`eventStore`/`readStore`/`broker` — **КАНОНИЧЕСКАЯ**: MINOR + revision,
 * НЕ аннотация. Аннотации по ADR-005 §3 — только `sourceFields` + `verification`.
 * Следствие: прибор, считающий профиль аннотацией, даёт ЛОЖНЫЙ ЗЕЛЁНЫЙ — при правке профиля оси обязаны
 * вырасти, и проверять надо ОБА класса раздельно (как уже сделано для Command: sourceFields vs uriName).
 */
export const CANONICAL_PROFILE_FIELDS = ["profile", "language", "eventStore", "readStore", "broker"];

/** Поля-аннотации: их правка двигает ТОЛЬКО sourceFieldsHash, не modelEdition/revision (ADR-005 §3). */
export const ANNOTATION_FIELDS = ["sourceFields", "verification"];

/** Является ли правка поля канонической (обязана поднять MINOR + revision). */
export function isCanonicalField(field) {
  return CANONICAL_PROFILE_FIELDS.includes(field);
}
/** Язык — обычный выбор, без ярлыков (владелец 2026-12-14). */
export const LANGUAGES = ["Rust", ".NET", "Go", "Kotlin"];

/** Хранилище агрегатов и событий (Command Store / Event Store). */
export const EVENT_STORES = ["PostgreSQL", "MongoDB", "ScyllaDB"];

/** Хранилище материализованных представлений (Read Store). */
export const READ_STORES = [
  "та же БД",
  "PostgreSQL · схема ReadModel",
  "PostgreSQL · отдельная БД",
  "ScyllaDB",
];

/** Брокер событий (EventBus). «Postgres», не «Postgres Outbox» — такого компонента нет. */
export const BROKERS = ["InMemory", "Postgres", "Kafka"];

/**
 * Четыре профиля. Тексты взяты со слайдов презентации дословно (таблица профиля + сценарий применения).
 * `symbol` — вырезанная из презентации иллюстрация профиля; `defaults` — что профиль предлагает.
 */
export const PROFILES = [
  {
    id: "single",
    name: "Single",
    slideTitle: "Одиночный процесс для старта и MVP",
    axis: "1 процесс (всё в одном)",
    processes: 1,
    roles: ["All"],
    rows: [
      ["Деплойменты", "1 процесс (Роль: All)"],
      ["Command DB (Запись)", "PostgreSQL (Event Sourcing)"],
      ["Read DB (Чтение)", "Та же инстанция PostgreSQL (без отдельной схемы)"],
      ["Шина (EventBus)", "InMemory"],
    ],
    scenario: "Локальная разработка, демонстрации, MVP. Идеально для нагрузки < 100 tps.",
    defaults: { eventStore: "PostgreSQL", readStore: "та же БД", broker: "InMemory" },
    overlay: "single/",
    env: ["DEPLOYMENT_ROLE=All", "EVENT_BUS_STRATEGY=InMemory"],
  },
  {
    id: "budget",
    name: "BudgetCqrs",
    slideTitle: "Логическое разделение при ограниченном бюджете",
    axis: "1 процесс (логическое разделение БД)",
    processes: 1,
    roles: ["All"],
    rows: [
      ["Деплойменты", "1 процесс (Роль: All)"],
      ["Command DB (Запись)", "PostgreSQL (Event Sourcing)"],
      ["Read DB (Чтение)", "PostgreSQL (Отдельная схема ReadModel)"],
      ["Шина (EventBus)", "InMemory"],
    ],
    scenario:
      "Полноценный продакшен с ограниченным бюджетом инфраструктуры. Даёт преимущества паттерна CQRS " +
      "(изоляция схем чтения и записи) без усложнения графа деплоймента Kubernetes.",
    defaults: { eventStore: "PostgreSQL", readStore: "PostgreSQL · схема ReadModel", broker: "InMemory" },
    overlay: "budget-cqrs/",
    env: ["DEPLOYMENT_ROLE=All", "EVENT_BUS_STRATEGY=InMemory", "READ_SCHEMA=ReadModel"],
  },
  {
    id: "cqrs",
    name: "Cqrs",
    slideTitle: "Классическое физическое разделение",
    axis: "2 процесса (Command / Query)",
    processes: 2,
    roles: ["Command", "Query"],
    rows: [
      ["Деплойменты", "2 независимых процесса (Роли: Command и Query)"],
      ["Command DB (Запись)", "MongoDB"],
      ["Read DB (Чтение)", "PostgreSQL (Полностью отдельная БД)"],
      ["Шина (EventBus)", "Postgres"],
    ],
    scenario:
      "Различные паттерны нагрузки на чтение и запись. Диапазон нагрузки 100–1000 tps. Позволяет " +
      "масштабировать узлы чтения независимо от узлов записи.",
    defaults: { eventStore: "MongoDB", readStore: "PostgreSQL · отдельная БД", broker: "Postgres" },
    overlay: "cqrs/",
    env: ["DEPLOYMENT_ROLE=Command", "DEPLOYMENT_ROLE=Query", "EVENT_BUS_STRATEGY=Postgres", "services: command:8080, query:8081"],
  },
  {
    id: "ceqrs",
    name: "Ceqrs",
    slideTitle: "Авангардная архитектура для бескомпромиссной нагрузки",
    axis: "3 процесса (Command / Event / Query)",
    processes: 3,
    roles: ["Command", "Event", "Query"],
    rows: [
      ["Деплойменты", "3 процесса (Command, Event, Query)"],
      ["Command DB (Запись)", "MongoDB"],
      ["Read DB (Чтение)", "ScyllaDB"],
      ["Шина (EventBus)", "Apache Kafka (Долговечный лог как источник истины)"],
    ],
    scenario:
      "Экстремальные нагрузки (>1000 tps), минимизация задержек, сложная дистрибуция событий. " +
      "Максимальная горизонтальная масштабируемость.",
    defaults: { eventStore: "MongoDB", readStore: "ScyllaDB", broker: "Kafka" },
    overlay: "ceqrs/",
    env: ["DEPLOYMENT_ROLE=Command", "DEPLOYMENT_ROLE=Event (без Service)", "DEPLOYMENT_ROLE=Query", "EVENT_BUS_STRATEGY=Kafka"],
  },
];

/**
 * Набор настроек РАСТЁТ с профилем (владелец 2026-12-14):
 *  Single      — только язык и одна БД (агрегаты, события и представления в одной);
 *  BudgetCqrs  — то же, но чтение идёт в отдельную СХЕМУ той же БД;
 *  Cqrs        — появляется деление: БД агрегатов/событий и БД материализованных представлений
 *                (ими может быть одна и та же БД);
 *  Ceqrs       — к предыдущему добавляется брокер событий (Kafka или Postgres; своего у нас пока нет).
 */
export const STACK_FIELDS = {
  single: [
    { key: "language", label: "Язык" },
    { key: "eventStore", label: "База данных", hint: "одна БД для агрегатов, событий и представлений" },
  ],
  budget: [
    { key: "language", label: "Язык" },
    { key: "eventStore", label: "База данных", hint: "та же БД, чтение — из отдельной схемы ReadModel" },
  ],
  cqrs: [
    { key: "language", label: "Язык" },
    { key: "eventStore", label: "БД агрегатов и событий" },
    { key: "readStore", label: "БД материализованных представлений", hint: "может быть та же, что и БД агрегатов" },
  ],
  ceqrs: [
    { key: "language", label: "Язык" },
    { key: "eventStore", label: "БД агрегатов и событий" },
    { key: "readStore", label: "БД материализованных представлений", hint: "может быть та же, что и БД агрегатов" },
    { key: "broker", label: "Брокер событий", hint: "своего брокера пока нет: Kafka или Postgres" },
  ],
};

/** Поля, видимые для профиля (порядок = порядок на форме). */
export function stackFieldsFor(profileId) {
  return STACK_FIELDS[profileId] ?? STACK_FIELDS.single;
}
export const PROFILE_INDEX = Object.fromEntries(PROFILES.map((p, i) => [p.id, i]));

/** Центры символов-кубов в картинке из презентации (замерено по `hero-cubes.png`, % ширины). */
export const CUBE_CENTERS_PCT = [9.21, 31.66, 56.85, 83.18];

/** Начальное состояние вкладки: Single — первая остановка оси (владелец 2026-12-14). */
export function initDeploymentProfile() {
  const p = PROFILES[0];
  return {
    profile: p.id,
    language: "Rust",
    eventStore: p.defaults.eventStore,
    readStore: p.defaults.readStore,
    broker: p.defaults.broker,
  };
}

/**
 * Применение профиля: подставляет умолчания и ГАСИТ то, чего в профиле ещё нет (владелец 2026/**
 * Применение профиля: подставляет умолчания и НОРМАЛИЗУЕТ скрытые поля (владелец 2026-12-14:
 * «чем дальше, тем больше настроек»). Single/BudgetCqrs — одна БД (в Budget чтение идёт в отдельную схему),
 * Cqrs — две БД (могут совпадать), Ceqrs — плюс брокер.
 */
export function applyProfile(state, profileId) {
  const p = PROFILES[PROFILE_INDEX[profileId]] ?? PROFILES[0];
  const visible = new Set(stackFieldsFor(p.id).map((f) => f.key));
  return {
    ...state,
    profile: p.id,
    eventStore: p.defaults.eventStore,
    readStore: visible.has("readStore") ? p.defaults.readStore : p.defaults.readStore,
    broker: visible.has("broker") ? p.defaults.broker : p.defaults.broker,
  };
}

/** Описание того, откуда читаются представления, когда отдельной БД нет. */
export function readStoreRelation(state) {
  const p = PROFILES[PROFILE_INDEX[state.profile]] ?? PROFILES[0];
  if (p.id === "single") return `та же БД ${state.eventStore} (без отдельной схемы)`;
  if (p.id === "budget") return `та же БД ${state.eventStore}, отдельная схема ReadModel`;
  return state.readStore;
}
export function isCustomCombination(state) {
  const p = PROFILES[PROFILE_INDEX[state.profile]] ?? PROFILES[0];
  return (
    state.eventStore !== p.defaults.eventStore ||
    state.readStore !== p.defaults.readStore ||
    state.broker !== p.defaults.broker
  );
}

/** Деплойменты и роли выбранного профиля. */
export function deploymentsOf(state) {
  const p = PROFILES[PROFILE_INDEX[state.profile]] ?? PROFILES[0];
  return { profile: p, deployments: p.processes, roles: p.roles };
}

/** Конфигурация «на выходе»: роли процессов + фактические стеки. */
export function configPreview(state) {
  const p = PROFILES[PROFILE_INDEX[state.profile]] ?? PROFILES[0];
  const visible = new Set(stackFieldsFor(p.id).map((f) => f.key));
  const lines = [
    ...p.env,
    `AggregateStore: ${state.eventStore}`,
    ...(visible.has("readStore")
      ? [`ReadStore: ${state.readStore}`]
      : [`ReadStore: ${readStoreRelation(state)}`]),
    ...(visible.has("broker") ? [`Broker: ${state.broker}`] : []),
    `Stack: ${state.language}`,
  ];
  if (isCustomCombination(state)) lines.push("# нестандартная комбинация: стеки отличаются от умолчаний профиля");
  return lines;
}
export function profileCaption(profileId) {
  const p = PROFILES[PROFILE_INDEX[profileId]] ?? PROFILES[0];
  return `${p.name} — ${p.slideTitle}`;
}
