// Контракт read-side (1-bbc §«Проект и DTF» + f872429a): в CanvasListItem присутствуют project и subdomain.
//
// ЗАЧЕМ ЭТОТ ФАЙЛ: у контракта слепая зона — в JSON-схеме полей нет намеренно (read-side контракт ≠ canonical
// schema), поэтому openapi-guard НЕ заметит, если сервис их не отдаёт. Юнит-тест «список отдал поля → 0
// дочитываний» работает на ЗАГЛУШКЕ и от реального сервиса не зависит — прокси-проверкой он не является.
// Этот скрипт — единственная проверка, которая видит РЕАЛЬНЫЙ список: живой GET на стенд, без заглушек.
//
// Выход: 0 — список отдаёт оба поля; 1 — НЕ отдаёт (контракт не реализован); 2 — стенд недоступен.
// Ключ — только из файла, в вывод не попадает (никогда не печатать key/заголовки).
//
// БЕЗ process.exit: после сетевых вызовов он роняет libuv на Windows (ассерт UV_HANDLE_CLOSING, 0xC0000409) —
// это случилось дважды за сутки (2026-12-13). Код выхода отдаётся через main() → process.exitCode.
//
// Адрес стенда и файл ключа переопределяются (как SNAPSHOT_DIR в snapshot.mjs), дефолт — preview-стенд:
//   BCC_BASE_URL   — полный путь списка, напр. https://<host>/api/v1/bounded-contexts
//   BCC_API_KEY_FILE — путь к файлу с ключом
// Зачем: клиент берёт адрес из настроек (bcApi.baseUrl), стенд может переехать (сервисы уже переносили
// в целевой репозиторий). Жёстко вшитый адрес дал бы ложное заключение от чужой точки. В выводе печатается
// хост (без ключа), чтобы по логу было видно, ГДЕ проверено.
import fs from "node:fs";

const DEFAULT_URL = (process.env.BCC_BASE_URL || "")
if (!DEFAULT_URL) { console.error("НЕ ПРОВЕРЕНО: DEFAULT_URL не задан — адрес берётся только из окружения (прод не дефолт)"); process.exit(2); }
const KEY_FILE = (process.env.BCC_API_KEY_FILE || process.env.BCC_API_KEY || "").trim();
if (!KEY_FILE) { console.error("НЕ ПРОВЕРЕНО: BCC_API_KEY_FILE/BCC_API_KEY не задан — ключ берётся только из окружения"); process.exit(2); }
const BASE = (process.env.BCC_BASE_URL || DEFAULT_URL).trim().replace(/\/+$/, "");
const URL_ = `${BASE}${BASE.includes("?") ? "&" : "?"}page=1&pageSize=50`;
const HOST = (() => { try { return new URL(BASE).host; } catch { return "(некорректный адрес)"; } })();

async function main() {
  if (!fs.existsSync(KEY_FILE)) {
    console.error("list-item-contract: нет файла ключа — проверка невозможна");
    return 2;
  }
  const key = fs.readFileSync(KEY_FILE, "utf8").trim();
  console.log(`list-item-contract: стенд = ${HOST}`);

  let res;
  try {
    res = await fetch(URL_, { headers: { Accept: "application/json", "X-Gravitee-Api-Key": key } });
  } catch (e) {
    console.error(`list-item-contract: стенд ${HOST} недоступен — ${e.message}`);
    return 2;
  }
  if (!res.ok) {
    console.error(`list-item-contract: HTTP ${res.status} — проверка невозможна`);
    return 2;
  }
  const body = await res.json();
  const items = Array.isArray(body.items) ? body.items : [];
  if (items.length === 0) {
    console.error("list-item-contract: реестр пуст — нечего проверять");
    return 2;
  }

  const has = (it, k) => Object.prototype.hasOwnProperty.call(it, k);
  const withProject = items.filter((it) => has(it, "project")).length;
  const withSubdomain = items.filter((it) => has(it, "subdomain")).length;
  const withBoth = items.filter((it) => has(it, "project") && has(it, "subdomain")).length;
  const sampleKeys = [...new Set(items.flatMap((it) => Object.keys(it)))].sort().join(", ");

  console.log(`list-item-contract: items=${items.length} | project=${withProject} | subdomain=${withSubdomain} | оба=${withBoth}`);
  console.log(`list-item-contract: ключи элемента списка = [${sampleKeys}]`);

  if (withBoth !== items.length) {
    console.error(
      `list-item-contract: КОНТРАКТ НЕ РЕАЛИЗОВАН — ${items.length - withBoth} из ${items.length} элементов списка не несут project+subdomain ` +
        `(1-bbc §«Проект и DTF», f872429a). Клиент обходится дочитыванием деталей (detailFetches=${items.length}).`,
    );
    return 1;
  }
  console.log("list-item-contract: OK — список отдаёт project и subdomain, дочитывание на клиенте не требуется");
  return 0;
}

process.exitCode = await main();
