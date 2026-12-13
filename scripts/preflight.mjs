// preflight — предполётный отчёт по всем живым приборам ОДНОЙ командой.
// Зачем: перед миграцией Command (@AR) нужно знать состояние пяти проверок сразу, а не собирать их по одной.
// Печатает таблицу «прибор → код → что значит», затем сводку «готово к миграции / не готово» и подсказку
// следующего шага. Коды приборов не переинтерпретируются: каждый прибор — источник правды о своём предмете.
//
// Выход: 0 = все приборы в ожидаемом для старта состоянии; 1 = есть незакрытые (печатается какие);
// 2 = прибор не смог выполниться (не путать с «красный по состоянию»).
import { spawnSync } from "node:child_process";

const SUITE = [
  { name: "check:list-item-contract", file: "scripts/check-list-item-contract.mjs", expect: 0, ok: "контракт списка реализован" },
  { name: "check:source-fields-diff", file: "scripts/check-source-fields-diff.mjs", expect: 0, ok: "BCC: правка sourceFields применяется" },
  { name: "check:uri-name-diff", file: "scripts/check-uri-name-diff.mjs", expect: 0, ok: "Command: uriName/noEndpointsReason/sourceFields применяются" },
  { name: "check:uri-name-route", file: "scripts/check-uri-name-route.mjs", expect: 0, ok: "Command: живой Publish строит маршрут по slug (FE-023)" },
  { name: "verify:command-matrix", file: "scripts/verify-command-matrix.mjs", expect: 0, ok: "матрица Command = предсказание 12/0" },
  // preflight — это ОБЪЯВЛЕННЫЙ критерий готовности (момент приёмки/старта), поэтому audit идёт в --strict:
  // «предупреждение» (@AR 13dd47af) уместно в обычном прогоне, а на приёмке подозрительное = отказ.
  { name: "audit:probes --strict", file: "scripts/audit-probes.mjs", args: ["--strict"], expect: 0, ok: "активных проб нет + нет синтетических apiVersion (реестр, не роли)" },
];

const rows = [];
let blocked = 0;
let broken = 0;
for (const s of SUITE) {
  const r = spawnSync("node", [s.file, ...(s.args ?? [])], { encoding: "utf8" });
  const code = r.status;
  const state = code === 2 ? "НЕ ВЫПОЛНЕН" : code === s.expect ? "OK" : "ЖДЁТ УСЛОВИЯ";
  if (code === 2) broken += 1;
  else if (code !== s.expect) blocked += 1;
  rows.push({ ...s, code, state });
}

const pad = (v, n) => String(v).padEnd(n);
console.log(pad("прибор", 30) + pad("код", 6) + pad("состояние", 18) + "что значит OK");
for (const r of rows) console.log(pad(r.name, 30) + pad(r.code, 6) + pad(r.state, 18) + r.ok);

console.log("");
if (broken > 0) {
  console.log(`ПРЕДПОЛЁТ: приборов не выполнилось ${broken} — это НЕ «красный по состоянию», проверь ключ/сеть/шаблон.`);
  process.exitCode = 2;
} else if (blocked > 0) {
  const waiting = rows.filter((r) => r.code !== r.expect).map((r) => r.name);
  console.log(`ПРЕДПОЛЁТ: не готово — ждут условия: ${waiting.join(", ")}`);
  console.log("Следующий шаг: фикс @MRD (probe.uri_name/no_endpoints_reason + сравнение source_fields) и выкатка Command; затем эта же команда должна дать 0 по всем.");
  process.exitCode = 1;
} else {
  console.log("ПРЕДПОЛЁТ: всё готово к миграции Command — приборы дают ожидаемые коды.");
  process.exitCode = 0;
}
