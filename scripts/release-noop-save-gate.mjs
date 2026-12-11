// release-noop-save-gate — снимает гейт noop-save (FE-021) ТОЛЬКО если живой прибор это доказал.
//
// Зачем: обещание «переведу NOOP_SAVE_FIXED=true живым фактом» — это обещание. Здесь оно превращено
// в механизм: команда запускает check:source-fields-diff и, если он даёт exit 0, правит флаг в
// commands-api.js, прогоняет тесты и коммитит. Если прибор даёт 1 (noop ещё на стенде) — ОТКАЗЫВАЕТСЯ
// и ничего не трогает. Снять гейт «по слову @DO» этот скрипт не даёт физически.
//
// Выход: 0 = гейт снят и закоммичен; 1 = noop ещё на стенде, гейт остаётся; 2 = не удалось выполнить.
// Требует ключ и сеть (через зонд). Не входит в npm test/CI.
import fs from "node:fs";
import { spawnSync } from "node:child_process";

const FILE = "src/lib/commands-api.js";
const run = (cmd, args) => spawnSync(cmd, args, { encoding: "utf8", shell: process.platform === "win32" });

// 1) прибор ДО любых правок
const probe = run("node", ["scripts/check-source-fields-diff.mjs"]);
const probeCode = probe.status;
console.log(`прибор check:source-fields-diff → exit ${probeCode}`);
if (probeCode !== 0) {
  console.log(probe.stdout.split("\n").filter(Boolean).slice(-3).map((l) => "  " + l).join("\n"));
  console.log("ОТКАЗ: noop-save ещё на стенде — гейт bcSaveBlockers остаётся. Ничего не изменено.");
  process.exit(probeCode === 1 ? 1 : 2);
}
console.log(probe.stdout.split("\n").filter((l) => /Start|OK/.test(l)).map((l) => "  " + l).join("\n"));

// 2) правка флага — ровно одна строка, с проверкой, что она единственная
const src = fs.readFileSync(FILE, "utf8");
const re = /const NOOP_SAVE_FIXED = false; \/\/[^\n]*/;
if (!re.test(src)) {
  console.error(`ОТКАЗ: не найдена строка «const NOOP_SAVE_FIXED = false; …» в ${FILE} — возможно, гейт уже снят или формат изменился.`);
  process.exit(2);
}
const next = src.replace(re, "const NOOP_SAVE_FIXED = true; // снят живым фактом: check:source-fields-diff → exit 0 (FE-021)");
fs.writeFileSync(FILE, next);

// 3) тесты обязаны остаться зелёными с новым значением
const t = run("node", ["node_modules/vitest/vitest.mjs", "run"]);
const m = (t.stdout.match(/Tests\s+(\d+) passed|(\d+) failed/g) || []).join("; ");
console.log(`vitest: ${m}`);
if (t.status !== 0) {
  fs.writeFileSync(FILE, src); // откат правки
  console.error("ОТКАЗ: тесты покраснели с NOOP_SAVE_FIXED=true — правка ОТКАЧЕНА, гейт на месте.");
  process.exit(2);
}

// 4) коммит с сообщением из файла (кавычки/кириллица в -m ломают PowerShell).
// git add обязателен: commit с pathspec по неиндексированному файлу падает (поймано proof-скриптом).
const msg = "fe: FE-021 — гейт noop-save снят ЖИВЫМ фактом\n\ncheck:source-fields-diff → exit 0 на стенде (Start → Save только sourceFields → GET применил значение).\nNOOP_SAVE_FIXED=false → true. Гейт bcSaveBlockers больше не блокирует сохранение полей владельца.\nСнятие выполнено скриптом scripts/release-noop-save-gate.mjs, который отказывается снимать гейт\nдо exit 0: обещание заменено механизмом.\n";
const tmp = ".tmp-msg-release.txt";
fs.writeFileSync(tmp, msg);
const a = run("git", ["add", FILE]);
const c = run("git", ["commit", "-q", "-F", tmp]);
fs.unlinkSync(tmp);
if (c.status !== 0) { console.error("ОТКАЗ: git commit не удался: " + c.stderr.trim()); process.exit(2); }
console.log("ГАТЕТ СНЯТ: NOOP_SAVE_FIXED=true, тесты зелёные, коммит создан (не запушен — push/PR/мерж по регламенту).");
process.exit(0);
