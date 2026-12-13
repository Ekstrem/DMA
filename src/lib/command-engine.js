/**
 * Переиспользуемый движок авторинговых команд канонического документа (five-canvas lifecycle).
 *
 * Общая для всех пяти сервисов часть контракта (BCC 3-command-api 0.5, ADC 3-command-api 0.1):
 *   Start → Draft v1; SaveDraft (только Draft; expectedVersion → 409 до no-op; no-op → прежняя версия);
 *   Publish (Draft → Published); Revise (Published → Draft); Deprecate (Draft|Published → Deprecated, reason).
 *   Deprecated терминален. X-Correlation-Id: exact retry → тот же результат; token + другой payload → 409.
 *   Duplicate identity → 409; отсутствие документа → 404; недопустимое состояние → 400.
 *
 * Специфика сервиса задаётся конфигурацией: identityKey (designId / designId+aggregateKey), idField ответа,
 * имена команд для сообщений об ошибках. Внешне — форма Response DTO (result/reasons/isSuccess).
 * contentHash-подобный отпечаток исключает sourceFields и прочие неканонические поля (fingerprintIgnore).
 */

export class CommandError extends Error {
  constructor(status, message, { reasons = [], correlationId = null } = {}) {
    super(message);
    this.status = status;
    this.reasons = reasons;
    this.correlationId = correlationId;
  }
}

export function describeCommandError(e) {
  switch (e.status) {
    case 409: return "Конфликт версии или повтор с другим содержимым — перезагрузите документ и повторите";
    case 404: return "Документ не найден на сервере";
    case 403: return "Нет прав на эту операцию";
    case 401: return "Требуется аутентификация";
    case 400: return `Отклонено инвариантом: ${e.reasons?.length ? e.reasons.join("; ") : e.message}`;
    case 0: return e.message ? `Сеть/клиент недоступны: ${e.message}` : "Сеть недоступна";
    default: return e.status >= 500 ? `Ошибка сервера (HTTP ${e.status})` : `HTTP ${e.status}: ${e.message}`;
  }
}

export function newCorrelationId() {
  return crypto.randomUUID();
}

/* ── Canonical JSON / fingerprint ───────────────────────────────── */

export function canonicalJson(v) {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v);
}

export function fingerprint(doc, ignore = []) {
  const rest = { ...doc };
  for (const k of ignore) delete rest[k];
  return canonicalJson(rest);
}

const clone = (v) => JSON.parse(JSON.stringify(v));

/* ── Mock store ─────────────────────────────────────────────────── */

export function createMockStore() {
  return { docs: new Map(), correlations: new Map() };
}

/**
 * @param {object} cfg
 *  - identityOf(request|doc) → строка уникальной идентичности (например `${designId}` или `${designId}|${aggregateKey}`)
 *  - idOf(doc) → id документа (aggregateId / aggregateDesignId)
 *  - designOf(doc) → { designId, aggregateKey? } — поля идентичности для Response
 *  - docOf(request) → документ без полей идентичности, expectedVersion, sourceFields и пр.
 *  - fingerprintIgnore — поля, не входящие в ContentHash
 *  - noun — «Canvas»/«AggregateDesign» для сообщений
 *  - validateDraft?(doc) → string[] причин для 400 (например обязательные поля при Start)
 */
export function createCommandEngine(cfg, store = createMockStore()) {
  const ok = (d, extra = {}) => ({
    ...cfg.designOf(d),
    [cfg.idField]: cfg.idOf(d),
    version: d.version,
    // ADR-005: мок отдаёт те же оси, что и канон, — иначе клиент «зелёный» здесь и падает на живом сервисе.
    revision: d.revision,
    modelEdition: d.modelEdition,
    status: d.status,
    result: "Success",
    reasons: [],
    isSuccess: true,
    ...extra,
  });

  function withCorrelation(correlationId, key, produce) {
    if (correlationId) {
      const prev = store.correlations.get(correlationId);
      if (prev) {
        if (prev.key !== key) throw new CommandError(409, "Correlation token reused with a different payload");
        return clone(prev.response);
      }
    }
    const response = produce();
    if (correlationId) store.correlations.set(correlationId, { key, response: clone(response) });
    return response;
  }

  const get = (id) => {
    const d = store.docs.get(id);
    if (!d) throw new CommandError(404, `${cfg.noun} not found`);
    return d;
  };
  // ADR-005 §4: ось конкурентности — revision. Мок обязан говорить на том же языке, что и канон,
  // иначе клиент «зелёный» в моке и падает на живом сервисе (это и ловил canon-parity).
  const revOf = (d) => (d.revision !== undefined && d.revision !== null ? d.revision : d.version);
  const stale = (d, expected) => {
    if (expected !== revOf(d)) throw new CommandError(409, "ExpectedRevision conflict");
  };

  return {
    store,
    idField: cfg.idField,
    designOf: cfg.designOf,
    stateKeyOf: cfg.stateKeyOf || {}, // например { aggregateKey: "_aggregateKey", apiVersion: "_apiVersionKey" }

    start(request, { correlationId = null } = {}) {
      const identity = cfg.identityOf(request);
      return withCorrelation(correlationId, `start:${identity}:${canonicalJson(request)}`, () => {
        for (const d of store.docs.values()) {
          if (cfg.identityOf(d) === identity) throw new CommandError(409, `Duplicate ${cfg.identityLabel}`, { correlationId });
        }
        // Идентичность (designId и все поля designOf) всегда сохраняется в документе и не проходит через docOf
        const { designId, expectedRevision, expectedVersion, ...rest } = request; // expectedVersion — только legacy-чтение
        const identityFields = cfg.designOf(request);
        const d = {
          ...cfg.docOf(rest),
          ...identityFields,
          designId,
          [cfg.idField]: cfg.newId ? cfg.newId(request) : designId,
          version: 1,
          status: "Draft",
          reason: null,
        };
        if (cfg.normalize) cfg.normalize(d); // серверная нормализация (например, вывод viewKey из tableName) — до валидации
        if (cfg.validateStart) {
          const reasons = cfg.validateStart(d);
          if (reasons.length) throw new CommandError(400, `${cfg.noun} start rejected`, { reasons, correlationId });
        }
        for (const k of cfg.fingerprintIgnore) if (rest[k] !== undefined) d[k] = rest[k];
        store.docs.set(cfg.idOf(d), d);
        return ok(d);
      });
    },

    saveDraft(id, request, { correlationId = null } = {}) {
      return withCorrelation(correlationId, `save:${id}:${request.expectedRevision}:${canonicalJson(request)}`, () => {
        const d = get(id);
        stale(d, request.expectedRevision);
        if (d.status !== "Draft") throw new CommandError(400, `SaveDraft is not allowed in ${d.status}`);
        const next = cfg.docOf(request);
        // Серверная нормализация входа (например, вывод viewKey из tableName) — до сравнения no-op
        if (cfg.normalize) cfg.normalize(next, d);
        const prev = cfg.docOf(d);
        // неканонические поля (fingerprintIgnore) не влияют на no-op, но сохраняются
        for (const k of cfg.fingerprintIgnore) {
          if (request[k] !== undefined) next[k] = request[k];
          if (d[k] !== undefined) prev[k] = d[k];
        }
        if (fingerprint(next, cfg.fingerprintIgnore) === fingerprint(prev, cfg.fingerprintIgnore)) {
          for (const k of cfg.fingerprintIgnore) if (request[k] !== undefined) d[k] = request[k];
          return ok(d); // no-op: версия прежняя
        }
        // Валидация Draft относительно существующего документа (например, идентичность View не меняется молча)
        if (cfg.validateDraft) {
          const reasons = cfg.validateDraft(next, d);
          if (reasons.length) throw new CommandError(400, `${cfg.noun} draft rejected`, { reasons });
        }
        Object.assign(d, next);
        d.revision = revOf(d) + 1; d.version = (d.version ?? 0) + 1; // revision — ось конкуренции, version — legacy-отображение
        return ok(d);
      });
    },

    publish(id, request, { correlationId = null } = {}) {
      return withCorrelation(correlationId, `publish:${id}:${request.expectedRevision}`, () => {
        const d = get(id);
        stale(d, request.expectedRevision);
        if (d.status !== "Draft") throw new CommandError(400, `Publish is not allowed in ${d.status}`);
        if (cfg.validatePublish) {
          const reasons = cfg.validatePublish(d);
          if (reasons.length) throw new CommandError(400, `${cfg.noun} is not publishable`, { reasons });
        }
        d.status = "Published";
        d.revision = revOf(d) + 1; d.version = (d.version ?? 0) + 1; // revision — ось конкуренции, version — legacy-отображение
        return ok(d);
      });
    },

    revise(id, request, { correlationId = null } = {}) {
      return withCorrelation(correlationId, `revise:${id}:${request.expectedRevision}`, () => {
        const d = get(id);
        stale(d, request.expectedRevision);
        if (d.status !== "Published") throw new CommandError(400, `Revise is not allowed in ${d.status}`);
        d.status = "Draft";
        d.revision = revOf(d) + 1; d.version = (d.version ?? 0) + 1; // revision — ось конкуренции, version — legacy-отображение
        return ok(d);
      });
    },

    deprecate(id, request, { correlationId = null } = {}) {
      return withCorrelation(correlationId, `deprecate:${id}:${request.expectedRevision}:${request.reason ?? ""}`, () => {
        const d = get(id);
        stale(d, request.expectedRevision);
        if (!["Draft", "Published"].includes(d.status)) throw new CommandError(400, `Deprecate is not allowed in ${d.status}`);
        d.status = "Deprecated";
        d.reason = request.reason ?? null;
        d.revision = revOf(d) + 1; d.version = (d.version ?? 0) + 1; // revision — ось конкуренции, version — legacy-отображение
        return ok(d);
      });
    },
  };
}

/**
 * UI-адаптер: выполняет команду над состоянием формы и возвращает { next, response }.
 * `next` несёт служебные поля: _apiId, _designId, _aggregateKey, _apiVersion, _apiStatus, _apiResult, _apiReasons.
 * Повторный Save → saveDraft того же id (по `_apiId`), Start — только когда документа ещё нет.
 */
export async function runCommand(engine, kind, state, { writeEnabled = true, reason = "" } = {}) {
  if (!writeEnabled) throw new CommandError(0, "Write недоступен: включён read-only preview");
  const correlationId = state._pendingCorrelation || newCorrelationId();
  let response;
  if (kind === "start") {
    response = engine.start(state.__startRequest, { correlationId });
  } else {
    if (!state._apiId) throw new CommandError(0, "Документ ещё не создан на сервере — сначала Start");
    // ADR-005: ось конкурентности — revision (у документа есть modelEdition как версия, но конкуренция на revision)
    const revisionOfState = state._apiRevision ?? state._apiVersion;
    if (revisionOfState === undefined || revisionOfState === null) throw new CommandError(0, "Нет revision загруженного документа");
    const id = state._apiId;
    const req = { expectedRevision: revisionOfState };
    switch (kind) {
      case "save": response = engine.saveDraft(id, { ...state.__saveRequest, expectedRevision: revisionOfState }, { correlationId }); break;
      case "publish": response = engine.publish(id, req, { correlationId }); break;
      case "revise": response = engine.revise(id, req, { correlationId }); break;
      case "deprecate": response = engine.deprecate(id, { ...req, reason }, { correlationId }); break;
      default: throw new CommandError(0, `Неизвестная команда ${kind}`);
    }
  }
  const { __startRequest, __saveRequest, ...rest } = state;
  // Служебные поля: _apiId/_designId/_apiVersion(status) + ключ идентичности (cfg.stateKeyOf)
  const next = {
    ...rest,
    _apiId: response[engine.idField],
    _designId: response.designId,
    _apiVersion: response.version,
    _apiStatus: response.status,
    _apiResult: response.result,
    _apiReasons: response.reasons || [],
    _pendingCorrelation: null,
  };
  for (const [responseKey, stateKey] of Object.entries(engine.stateKeyOf || {})) {
    if (response[responseKey] !== undefined) next[stateKey] = response[responseKey];
  }
  return { next, response };
}
