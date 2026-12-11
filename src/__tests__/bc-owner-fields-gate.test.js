import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { bcSaveBlockers } from "../lib/commands-api.js";
import { detailToBcState } from "../lib/registry-api.js";
import { initBC } from "../lib/schema.js";

/**
 * FE-021 / @LM 6fc53f98: до шестого SHA @MRD (п.в) сервис возвращает 200 и НЕ применяет правку полей
 * владельца (project/subdomain) у существующего документа — noop-save. Гейт блокирует Save ДО отправки.
 *
 * УРОК 2026-12-12 (поймано proof-скриптом release:noop-save-gate): первые версии этих тестов были
 * жёстко привязаны к NOOP_SAVE_FIXED=false — при снятии гейта (флаг → true) они КРАСНЕЛИ, и скрипт съёма
 * отказывался работать. Тесты гейта обязаны быть верны при ЛЮБОМ значении флага: они проверяют режим,
 * а не текущую константу. Режим читается из исходника — тот же источник, что и для скрипта съёма.
 */
const FLAG = readFileSync(new URL("../lib/commands-api.js", import.meta.url), "utf8").match(/const NOOP_SAVE_FIXED = (\w+);/)?.[1] === "true";
const GATE_ON = !FLAG;
const MODE = GATE_ON ? "гейт ВКЛ (до п.в)" : "гейт СНЯТ (п.в на стенде)";

const DOC = {
  id: "c1", designId: "d1", name: "Board", purpose: "p", classification: "Core", role: "Execution", status: "Draft", version: 1,
  inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [], sourceFields: {}, updatedAt: "x",
};
const existing = (over = {}) => { const st = detailToBcState({ ...DOC, ...over }); return st; };

describe(`FE-021: bcSaveBlockers — режим «${MODE}»`, () => {
  it("НОВЫЙ документ (нет _apiId) + project → всегда СВОБОДЕН: Start применяет sourceFields сразу, в любом режиме", () => {
    expect(bcSaveBlockers({ ...initBC(), project: "DTF", subdomain: "Метрики" })).toEqual([]);
  });
  it("документ не грузился с сервера (нет _ownerOriginal) → СВОБОДЕН в любом режиме: сравнивать не с чем", () => {
    expect(bcSaveBlockers({ ...initBC(), _apiId: "x", project: "DTF" })).toEqual([]);
  });
  it("существующий документ, поля владельца НЕ тронуты → СВОБОДЕН в любом режиме", () => {
    const st = existing(); st.purpose = "изменено";
    expect(bcSaveBlockers(st)).toEqual([]);
  });
  it("возврат к исходному значению — не правка → СВОБОДЕН в любом режиме (негативный контроль)", () => {
    const st = existing({ sourceFields: { project: "Chat" } });
    st.project = "XDiary"; st.project = "Chat";
    expect(bcSaveBlockers(st)).toEqual([]);
  });
});

if (GATE_ON) {
  describe(`FE-021: пока гейт ВКЛ — правка полей владельца блокируется ДО отправки`, () => {
    it("изменённый project → блокер с причиной про noop-save", () => {
      const st = existing(); st.project = "DTF";
      const r = bcSaveBlockers(st);
      expect(r).toHaveLength(1);
      expect(r[0]).toMatch(/noop|не примен/);
    });
    it("изменённый subdomain → блокер", () => {
      const st = existing(); st.subdomain = "Метрики";
      expect(bcSaveBlockers(st)).toHaveLength(1);
    });
    it("очистка project тоже блокируется — noop съест и её", () => {
      const st = existing({ sourceFields: { project: "Chat" } });
      expect(bcSaveBlockers(st)).toEqual([]);
      st.project = "";
      expect(bcSaveBlockers(st)).toHaveLength(1);
    });
  });
} else {
  describe("FE-021: гейт СНЯТ — сохранение свободно, гейт больше не блокирует ничего", () => {
    it("изменённые project/subdomain у существующего документа → НИ ОДНОГО блокера", () => {
      const st = existing({ sourceFields: { project: "Chat" } });
      st.project = "DTF"; st.subdomain = "Метрики";
      expect(bcSaveBlockers(st)).toEqual([]);
    });
    it("и очистка тоже свободна — сервис применяет её", () => {
      const st = existing({ sourceFields: { project: "Chat" } });
      st.project = "";
      expect(bcSaveBlockers(st)).toEqual([]);
    });
    it("флаг снят НЕ вручную, а скриптом съёма: комментарий в исходнике ссылается на живой факт", () => {
      const src = readFileSync(new URL("../lib/commands-api.js", import.meta.url), "utf8");
      expect(src).toMatch(/NOOP_SAVE_FIXED = true; \/\/ снят живым фактом/);
    });
  });
}
