/**
 * Живой HTTP-транспорт к сервисам через Gravitee — общий для всех пяти артефактов.
 *
 * Base URL берётся из настроек (host из `bcApi.baseUrl`), путь артефакта добавляется канонический:
 *   bounded-contexts · aggregate-designs · command-apis · query-apis · materialized-views
 * Один ключ Gravitee действует на все пять API (проверено на стенде настоящим HTTP-клиентом:
 * GET без ключа 401, с ключом 200, POST {} → 400 на всех пяти).
 *
 * Живой путь включается только при заданных Base URL и ключе; иначе модули работают на мок-движке
 * (демо и снимок-режим Pages не ходят в сеть).
 */
import { getSettings } from "./registry-api";

/** Адрес края артефакта: host из настроек + `/api/v1/<artifact>`. */
export function liveBase(artifact) {
  const { baseUrl } = getSettings();
  const host = String(baseUrl || "").replace(/\/api\/v1\/[^/]+\/?$/, "");
  return host ? `${host}/api/v1/${artifact}` : "";
}

/** Включён ли живой режим: заданы Base URL и ключ. */
export function liveOn() {
  const s = getSettings();
  return Boolean(s.baseUrl && s.apiKey);
}

/**
 * HTTP-вызов с JSON. Ошибки не глотаем: `CommandError(status, message)` с причинами сервиса
 * (`reasons`/`errors`), чтобы UI показал, чего не хватает (например, блокеры Publish).
 * Сетевой сбой → status 0 (в UI «шлюз недоступен»).
 */
export async function liveJson(artifact, method, path, body, CommandError) {
  const { apiKey } = getSettings();
  let res;
  try {
    res = await fetch(liveBase(artifact) + path, {
      method,
      headers: { "Content-Type": "application/json", Accept: "application/json", "X-Gravitee-Api-Key": apiKey },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    throw new CommandError(0, `Шлюз недоступен: ${e.message}`);
  }
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    /* не JSON — оставляем null */
  }
  if (!res.ok) {
    const reasons = json?.reasons ?? json?.errors ?? [];
    const base = json?.title || json?.detail || json?.message || `HTTP ${res.status}`;
    throw new CommandError(res.status, reasons.length ? `${base}: ${reasons.join("; ")}` : base);
  }
  return json;
}
