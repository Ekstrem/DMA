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

/** Применение профиля: подставляет умолчания хранилищ и брокера, язык НЕ трогает. */
export function applyProfile(state, profileId) {
  const p = PROFILES[PROFILE_INDEX[profileId]] ?? PROFILES[0];
  return {
    ...state,
    profile: p.id,
    eventStore: p.defaults.eventStore,
    readStore: p.defaults.readStore,
    broker: p.defaults.broker,
  };
}

/** Отличается ли комбинация от умолчаний профиля. */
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
  const lines = [
    ...p.env,
    `AggregateStore: ${state.eventStore}`,
    `ReadStore: ${state.readStore}`,
    `Broker: ${state.broker}`,
    `Stack: ${state.language}`,
  ];
  if (isCustomCombination(state)) lines.push("# нестандартная комбинация: стеки отличаются от умолчаний профиля");
  return lines;
}

/** Подпись профиля: имя + то, что написано на слайде профиля. */
export function profileCaption(profileId) {
  const p = PROFILES[PROFILE_INDEX[profileId]] ?? PROFILES[0];
  return `${p.name} — ${p.slideTitle}`;
}
