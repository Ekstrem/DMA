import fs from "node:fs";
import { it, expect } from "vitest";
import { detailToBcState } from "../lib/registry-api.js";

// Одноразовая live-проверка маппинга реального Draft с preview-стенда (FE-007).
// Запускается только при наличии .live-detail.json (выгружается вручную с ключом), иначе skip — в обычный прогон не входит.
const live = fs.existsSync(".live-detail.json") ? it : it.skip;

live("live: маппинг реального Draft с preview-стенда в initBC (FE-007)", () => {
  const d = JSON.parse(fs.readFileSync(".live-detail.json", "utf8"));
  const bc = detailToBcState(d);
  const log = (s) => process.stdout.write(s + "\n");
  log(`name: ${bc.name}`);
  log(`classification: ${bc.classification} | role: ${bc.role}`);
  log(`inbound: ${bc.inbound.map((r) => `${r.who} → ${r.what} [${r.format}]`).join(" | ")}`);
  log(`outbound: ${bc.outbound.map((r) => `${r.whom} ← ${r.what} [${r.format}]`).join(" | ")}`);
  log(`language: ${bc.language.map((t) => t.term).join(", ")}`);
  log(`decisions: ${bc.decisions.length} assumptions: ${bc.assumptions.length}`);
  log(`dependencies: ${bc.dependencies.map((x) => `${x.context} (${x.type})`).join(", ")}`);
  log(`_apiId: ${bc._apiId} _apiVersion: ${bc._apiVersion} _apiStatus: ${bc._apiStatus}`);
  const empty = ["inbound", "outbound", "language", "decisions", "assumptions", "dependencies"].flatMap((k) => bc[k]).filter((r) => Object.entries(r).every(([kk, v]) => kk === "_id" || v === "")).length;
  log(`пустых строк после маппинга: ${empty}`);
  expect(bc.name).toBe(d.name);
  expect(bc._apiVersion).toBe(1);
  expect(bc.inbound.length).toBe(d.inbound.length);
});