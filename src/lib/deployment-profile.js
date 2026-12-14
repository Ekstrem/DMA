/**
 * Профили развёртывания (вкладка 6) — данные и правила.
 *
 * Источник: `4-configurations-profiles-report.md` (сводная таблица §1, профили §2, правила §3).
 * Смысл вкладки: один документ дизайна — четыре профиля развёртывания; профиль задаёт РОЛИ процессов
 * и ИНФРАСТРУКТУРУ, а не язык. Язык и стеки хранилищ/брокера выбираются отдельно (владелец 2026-12-14).
 */

/** Язык — обычный выбор, без ярлыков «легаси» (владелец 2026-12-14). */
export const LANGUAGES = ["Rust", ".NET", "Go"];

/** Хранилище агрегатов и событий (Command Store / Event Store). */
export const EVENT_STORES = ["PostgreSQL", "MongoDB", "ScyllaDB"];

/** Хранилище материализованных представлений (Read Store). */
export const READ_STORES = ["PostgreSQL · схема ReadModel", "PostgreSQL · отдельная БД", "ScyllaDB", "та же БД"];

/** Брокер событий (EventBus). */
export const BROKERS = ["InMemory", "Postgres Outbox", "Kafka"];

/**
 * Четыре профиля: порядок — ось «рост нагрузки». Поля `defaults` — то, что профиль ПРЕДЛАГАЕТ;
 * пользователь может переопределить, и тогда комбинация помечается как нестандартная.
 */
export const PROFILES = [
  {
    id: "single",
    name: "Single",
    axis: "1 процесс (всё в одном)",
    processes: 1,
    roles: ["All"],
    defaults: { eventStore: "PostgreSQL", readStore: "та же БД", broker: "InMemory" },
    overlay: "single/",
    resources: "50m/200m · 64Mi/128Mi",
    when: "Локальная разработка, демо, MVP — самый дешёвый старт.",
    env: ["DEPLOYMENT_ROLE=All", "EVENT_BUS_STRATEGY=InMemory"],
  },
  {
    id: "budget",
    name: "BudgetCqrs",
    axis: "1 процесс (логическое разделение БД)",
    processes: 1,
    roles: ["All"],
    defaults: { eventStore: "PostgreSQL", readStore: "PostgreSQL · схема ReadModel", broker: "InMemory" },
    overlay: "budget-cqrs/",
    resources: "50m/200m · 64Mi/128Mi",
    when: "Продакшен с ограниченным бюджетом: CQRS-разделение без второго процесса.",
    env: ["DEPLOYMENT_ROLE=All", "EVENT_BUS_STRATEGY=InMemory", "READ_SCHEMA=ReadModel"],
  },
  {
    id: "cqrs",
    name: "Cqrs",
    axis: "2 процесса (Command / Query)",
    processes: 2,
    roles: ["Command", "Query"],
    defaults: { eventStore: "MongoDB", readStore: "PostgreSQL · отдельная БД", broker: "Postgres Outbox" },
    overlay: "cqrs/",
    resources: "50m/200m · 64Mi/128Mi",
    when: "Разные паттерны Command и Read: запись и чтение масштабируются независимо.",
    env: ["DEPLOYMENT_ROLE=Command", "DEPLOYMENT_ROLE=Query", "EVENT_BUS_STRATEGY=Postgres", "services: command:8080, query:8081"],
  },
  {
    id: "ceqrs",
    name: "Ceqrs",
    axis: "3 процесса (Command / Event / Query)",
    processes: 3,
    roles: ["Command", "Event", "Query"],
    defaults: { eventStore: "MongoDB", readStore: "ScyllaDB", broker: "Kafka" },
    overlay: "ceqrs/",
    resources: "100m/500m · 128Mi/256Mi",
    when: "Высокая нагрузка и горизонтальное масштабирование; Event — внутренний процессор без Service.",
    env: ["DEPLOYMENT_ROLE=Command", "DEPLOYMENT_ROLE=Event (без Service)", "DEPLOYMENT_ROLE=Query", "EVENT_BUS_STRATEGY=Kafka"],
  },
];

export const PROFILE_INDEX = Object.fromEntries(PROFILES.map((p, i) => [p.id, i]));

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
 * Применение профиля: подставляет его умолчания для хранилищ и брокера, язык НЕ трогает
 * (язык — независимый выбор: профиль задаёт роли и инфраструктуру, не язык).
 */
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

/** Отличается ли текущая комбинация от умолчаний профиля — тогда показываем честную пометку. */
export function isCustomCombination(state) {
  const p = PROFILES[PROFILE_INDEX[state.profile]] ?? PROFILES[0];
  return (
    state.eventStore !== p.defaults.eventStore ||
    state.readStore !== p.defaults.readStore ||
    state.broker !== p.defaults.broker
  );
}

/** Деплойменты и роли для выбранного профиля (то, что попадёт в конфиг). */
export function deploymentsOf(state) {
  const p = PROFILES[PROFILE_INDEX[state.profile]] ?? PROFILES[0];
  return { profile: p, deployments: p.processes, roles: p.roles };
}

/**
 * Конфигурация «на выходе»: роли процессов + фактические стеки. Возвращает массив строк для панели кода —
 * без обещаний, ровно те ключи, что есть в навыке (DEPLOYMENT_ROLE, EVENT_BUS_STRATEGY) плюс выбранные стеки.
 */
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

/** Подпись профиля для картинки и подсказок (название слайда на картинке — владелец 2026-12-14). */
export function profileCaption(profileId) {
  const p = PROFILES[PROFILE_INDEX[profileId]] ?? PROFILES[0];
  return `${p.name} — ${p.axis}`;
}
