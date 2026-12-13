/**
 * ЦЕЛЬ ЗАПИСИ ДЛЯ ПРОБ — один вход, чтобы «проба создала мусор на стенде» стало невозможно по умолчанию.
 *
 * ПРИЧИНА (владелец 2026-12-13): «почему ты на проде проводишь тестирование? у нас есть тестовый контур…
 * на проде тестить запрещаю мусором». Факт: скрипты `stage2-*` и часть скретч-скриптов генерировали
 * `crypto.randomUUID()` на каждый прогон и создавали НОВЫЙ документ в реестре стенда — так появились
 * 43 строки «FE021 noop-probe» и 4 «FE-001 stage2 probe (corr)». Deprecated терминален, DELETE-маршрута нет,
 * поэтому эти строки остаются навсегда.
 *
 * ПРАВИЛО ТЕПЕРЬ:
 *  1) запись разрешена ТОЛЬКО при явном `PROBE_ALLOW_WRITE=1` — иначе скрипт падает с exit 2;
 *  2) создание нового документа запрещено: `designId` берётся из env (`PROBE_DESIGN_ID`) или из фикстуры
 *     reuse, а `apiVersion` фиксируется (`PROBE_API_VERSION`, дефолт `1.0.0`);
 *  3) стенд по умолчанию — тестовый контур (`PROBE_BASE_URL`); прод-хост требует ещё `PROBE_ALLOW_PROD=1`.
 *
 * Контракт для тестов: `resolveProbeWrite()` возвращает `{baseUrl, designId, apiVersion}` или бросает
 * ошибку с точной причиной — её печатает скрипт и завершает работу без сетевых вызовов.
 */

export const PROD_HOST = "xdiary-vps1.taile0b6ee.ts.net";

/** Базовый адрес из env; прод-хост требует отдельного разрешения. */
export function resolveProbeBase() {
  const base = process.env.PROBE_BASE_URL || "";
  if (!base) throw new Error("PROBE_BASE_URL не задан: укажи адрес ТЕСТОВОГО контура (на прод писать нельзя)");
  if (base.includes(PROD_HOST) && process.env.PROBE_ALLOW_PROD !== "1") {
    throw new Error(`PROBE_BASE_URL указывает на СТЕНД (${PROD_HOST}); для записи на нём нужен PROBE_ALLOW_PROD=1 и reuse designId`);
  }
  return base.replace(/\/+$/, "");
}

/** Фиксированный designId: только из env/фикстуры, никаких randomUUID. */
export function resolveProbeDesignId(kind = "probe", fallback = "") {
  const id = process.env.PROBE_DESIGN_ID || fallback;
  if (!id) {
    throw new Error(
      `новый документ создавать нельзя (${kind}): задай PROBE_DESIGN_ID — фиксированный designId существующей ` +
        `reuse-фикстуры. Проба обязана переиспользовать документ, а не плодить строки в реестре`
    );
  }
  return id;
}

/** Полная проверка перед любой записью. */
export function resolveProbeWrite(kind = "probe", fallbackDesignId = "") {
  if (process.env.PROBE_ALLOW_WRITE !== "1") {
    throw new Error("запись запрещена: выставь PROBE_ALLOW_WRITE=1 осознанно (это изменение данных контура)");
  }
  return {
    baseUrl: resolveProbeBase(),
    designId: resolveProbeDesignId(kind, fallbackDesignId),
    apiVersion: process.env.PROBE_API_VERSION || "1.0.0",
  };
}

/** Печать причины и выход без сети — единый вид для скриптов. */
export function failProbe(e) {
  console.error(`probe-guard: ${e?.message || e}`);
  process.exit(2);
}
