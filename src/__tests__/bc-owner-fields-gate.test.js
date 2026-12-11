import { describe, it, expect } from "vitest";
import { bcSaveBlockers } from "../lib/commands-api.js";
import { detailToBcState } from "../lib/registry-api.js";
import { initBC } from "../lib/schema.js";

/**
 * FE-021 / @LM 6fc53f98: «бери FE-021 в работу ПОСЛЕ noop-save-фикса, раньше — запись съестся».
 * Сервис (до шестого SHA, п.в) НЕ применяет diff sourceFields при неизменном canonical: Save вернёт 200,
 * а правка project/subdomain молча не сохранится — пользователь решит, что сохранилось.
 * Это тот же класс «молчаливого не-применения», что ловили весь день. Гейт — ДО отправки, с причиной.
 *
 * Граница гейта: блокируется ТОЛЬКО правка полей владельца у СУЩЕСТВУЮЩЕГО документа. Новое создание (Start)
 * и сохранение без правки этих полей — свободны: там нечего «съедать».
 */
const DOC = {
  id: "c1", designId: "d1", name: "Board", purpose: "p", classification: "Core", role: "Execution", status: "Draft", version: 1,
  inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [], sourceFields: {}, updatedAt: "x",
};

describe("FE-021: гейт Save до шестого SHA — правка полей владельца не уходит в noop", () => {
  it("существующий документ + изменённый project → блокер ДО отправки, с причиной про noop-save", () => {
    const st = detailToBcState(DOC);
    st.project = "DTF";
    const r = bcSaveBlockers(st);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatch(/noop|не примен/);
    expect(r[0]).toMatch(/шест|6/);
  });
  it("существующий документ + изменённый subdomain → блокер", () => {
    const st = detailToBcState(DOC);
    st.subdomain = "Метрики";
    expect(bcSaveBlockers(st)).toHaveLength(1);
  });
  it("НОВЫЙ документ (нет _apiId) + project → СВОБОДЕН: Start применяет sourceFields сразу", () => {
    const st = { ...initBC(), project: "DTF", subdomain: "Метрики" };
    expect(bcSaveBlockers(st)).toEqual([]);
  });
  it("существующий документ, поля владельца НЕ тронуты → свободен (нечего съедать)", () => {
    const st = detailToBcState(DOC);
    st.purpose = "изменённое описание";
    expect(bcSaveBlockers(st)).toEqual([]);
  });
  it("существующий документ: очистка project тоже блокируется — noop съест и её", () => {
    const st = detailToBcState({ ...DOC, sourceFields: { project: "Chat" } });
    expect(bcSaveBlockers(st)).toEqual([]); // не трогал
    st.project = "";
    expect(bcSaveBlockers(st)).toHaveLength(1);
  });
  it("НЕГАТИВНЫЙ КОНТРОЛЬ: возврат к исходному значению — не правка, блокера нет", () => {
    const st = detailToBcState({ ...DOC, sourceFields: { project: "Chat" } });
    st.project = "XDiary";
    st.project = "Chat";
    expect(bcSaveBlockers(st)).toEqual([]);
  });
});
