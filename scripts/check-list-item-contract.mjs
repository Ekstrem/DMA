// Контракт read-side (1-bbc §«Проект и DTF» + f872429a): в CanvasListItem присутствуют project и subdomain.
//
// ЗАЧЕМ ЭТОТ ФАЙЛ: у контракта слепая зона — в JSON-схеме полей нет намеренно (read-side контракт ≠ canonical
// schema), поэтому openapi-guard НЕ заметит, если сервис их не отдаёт. Юнит-тест «список отдал поля → 0
// дочитываний» работает на ЗАГЛУШКЕ и от реального сервиса не зависит — прокси-проверкой он не является.
// Этот скрипт — единственная проверка, которая видит РЕАЛЬНЫЙ список: живой GET на стенд, без заглушек.
//
// Выход: 0 — список отдаёт оба поля; 1 — НЕ отдаёт (контракт не реализован); 2 — стенд недоступен.
// Ключ — только из файла, в вывод не попадает (никогда не печатать key/заголовки).
import fs from "node:fs";

const KEY_FILE = "C:/Users/About/Documents/DTF/secrets/bcc-preview-apikey.txt";
const URL_ = "https://xdiary-vps1.taile0b6ee.ts.net/api/v1/bounded-contexts?page=1&pageSize=50";

if (!fs.existsSync(KEY_FILE)) {
  console.error("list-item-contract: нет файла ключа — проверка невозможна");
  process.exit(2);
}
const key = fs.readFileSync(KEY_FILE, "utf8").trim();

let res;
try {
  res = await fetch(URL_, { headers: { Accept: "application/json", "X-Gravitee-Api-Key": key } });
} catch (e) {
  console.error(`list-item-contract: стенд недоступен — ${e.message}`);
  process.exit(2);
}
if (!res.ok) {
  console.error(`list-item-contract: HTTP ${res.status} — проверка невозможна`);
  process.exit(2);
}
const body = await res.json();
const items = Array.isArray(body.items) ? body.items : [];
if (items.length === 0) {
  console.error("list-item-contract: реестр пуст — нечего проверять");
  process.exit(2);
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
  process.exit(1);
}
console.log("list-item-contract: OK — список отдаёт project и subdomain, дочитывание на клиенте не требуется");
