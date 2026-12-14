/**
 * Адрес для приборов и для снимка. ПРОД ЗАКРЫТ ДЛЯ ПРОБ ПОЛНОСТЬЮ.
 *
 * Решение владельца 2026-12-14: «Запрещаю [тестовый контур на прод-VPS]. Для тестов есть специальная VPS (dev).
 * Вот там тесты должны проводиться CI/CD». Поэтому:
 *  - `resolveBase`/`resolveHost` (приборы: check-*, verify-*, audit-*, stage2-*) НИКОГДА не принимают
 *    продуктовый хост — ни с каким флагом. Проба на проде невозможна по построению;
 *  - `resolveSnapshotSource` — отдельная функция для ЧТЕНИЯ реестра при сборке витринного снимка
 *    (это не тест, а подготовка данных), и она требует явного `SNAPSHOT_ALLOW_PROD=1`.
 */

export const PROD_HOST = "xdiary-vps1.taile0b6ee.ts.net";
export const PROD_FORBIDDEN =
  "продуктовый стенд закрыт для приборов (решение владельца 2026-12-14): тесты идут на dev-VPS через CI/CD";

function readEnv(envName) {
  const raw = (process.env[envName] || "").trim();
  if (!raw) throw new Error(`${envName} не задан: адрес берётся только из окружения (dev-VPS контур)`);
  return raw;
}

function assertNotProd(raw, envName) {
  if (raw.includes(PROD_HOST)) throw new Error(`${envName} указывает на продуктовый стенд: ${PROD_FORBIDDEN}`);
}

/** Базовый URL сервиса без завершающего слэша. Прод запрещён всегда. */
export function resolveBase(envName) {
  const raw = readEnv(envName);
  assertNotProd(raw, envName);
  return raw.replace(/\/+$/, "");
}

/** Хост без пути (приборы сами дописывают `/api/v1/...`). Прод запрещён всегда. */
export function resolveHost(envName) {
  const base = resolveBase(envName);
  try {
    return new URL(base).origin;
  } catch {
    throw new Error(`${envName} не похож на URL: ${base}`);
  }
}

/**
 * Источник для СБОРКИ СНИМКА витрины: это чтение данных, а не проба. Продуктовый реестр допустим только
 * с явным `SNAPSHOT_ALLOW_PROD=1` — чтобы «случайно прочитать прод» было так же невозможно, как «случайно
 * прогнать пробу на проде».
 */
export function resolveSnapshotSource(envName) {
  const raw = readEnv(envName);
  if (raw.includes(PROD_HOST) && process.env.SNAPSHOT_ALLOW_PROD !== "1") {
    throw new Error(`${envName} указывает на продуктовый стенд: для чтения реестра в снимок нужен SNAPSHOT_ALLOW_PROD=1`);
  }
  return raw.replace(/\/+$/, "");
}

/** Единый вид отказа: печать причины и выход 2 (не красный и не зелёный — «НЕ ПРОВЕРЕНО»). */
export function failTarget(e) {
  console.error(`probe-target: ${e?.message || e}`);
  process.exit(2);
}
