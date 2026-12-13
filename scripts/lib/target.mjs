/**
 * Общий резолвер адреса для приборов: ПРОД — НЕ ДЕФОЛТ (владелец 2026-12-13/14).
 *
 * Факт: приборы (`check-*`, `measure-*`, `verify-*`, `refresh-snapshot-live`) держали в коде адрес
 * продуктового стенда как значение по умолчанию. Из-за этого любая проба «просто запускалась» и писала
 * на прод: так появились 43 «FE021 noop-probe», 4 «FE-001 stage2 probe (corr)» и фикстура
 * «probe: sourceFields diff», которую владелец увидел в списке как тест на проде.
 *
 * ПРАВИЛО: адрес задаётся ТОЛЬКО переменной окружения. Продуктовый хост допускается лишь при явном
 * `PROBE_ALLOW_PROD=1`, и это отдельное осознанное решение, а не «дефолт». Чтение — на тестовом контуре.
 */

export const PROD_HOST = "xdiary-vps1.taile0b6ee.ts.net";
export const PROD_HINT = "адрес задаётся переменной окружения (тестовый контур); прод — только с PROBE_ALLOW_PROD=1";

/** Базовый URL сервиса без завершающего слэша. Бросает, если env не задан или это прод без разрешения. */
export function resolveBase(envName, { allowProd = false } = {}) {
  const raw = (process.env[envName] || "").trim();
  if (!raw) throw new Error(`${envName} не задан: ${PROD_HINT}`);
  if (raw.includes(PROD_HOST) && !(allowProd || process.env.PROBE_ALLOW_PROD === "1")) {
    throw new Error(`${envName} указывает на продуктовый стенд (${PROD_HOST}); нужен PROBE_ALLOW_PROD=1`);
  }
  return raw.replace(/\/+$/, "");
}

/** Хост без пути (для приборов, которые сами дописывают `/api/v1/...`). */
export function resolveHost(envName, { allowProd = false } = {}) {
  const base = resolveBase(envName, { allowProd });
  try {
    return new URL(base).origin;
  } catch {
    throw new Error(`${envName} не похож на URL: ${base}`);
  }
}

/** Единый вид отказа: печать причины и выход 2 (не красный и не зелёный — «НЕ ПРОВЕРЕНО»). */
export function failTarget(e) {
  console.error(`probe-target: ${e?.message || e}`);
  process.exit(2);
}
