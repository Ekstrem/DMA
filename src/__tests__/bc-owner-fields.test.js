import { describe, it, expect } from "vitest";
import { bcStateToDocument } from "../lib/commands-api.js";
import { detailToBcState } from "../lib/registry-api.js";
import { initBC, BC_PROJECTS } from "../lib/schema.js";

/**
 * FE-021: project/subdomain — поля ВЛАДЕЛЬЦА МОДЕЛИ (канон 1-bbc §«Проект и DTF»). Хранятся в sourceFields.
 * Сервис заменяет sourceFields ЦЕЛИКОМ (dto.rs: source_fields: self.source_fields) — поэтому главный риск:
 * правка project уничтожает миграционные ключи (migration.*, sourceText). Эти тесты — про то, что не уничтожает.
 */
const DOC = {
  id: "c1", designId: "d1", name: "Board", purpose: "p", classification: "Core", role: "Execution", status: "Published", version: 4,
  inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [],
  sourceFields: { "migration.sourceRef": { repository: "Chat", contextDir: "03-ddd/BC-Board" }, project: "Chat", sourceText: "# …" },
  updatedAt: "2026-12-11T10:00:00Z",
};
const base = () => ({ ...initBC(), name: "Board", purpose: "p" });

describe("FE-021: чтение project/subdomain", () => {
  it("из sourceFields; попутно исходный map попадает в форму целиком (иначе правка затрёт migration.*)", () => {
    const st = detailToBcState(DOC);
    expect(st.project).toBe("Chat");
    expect(st.subdomain).toBe("");
    expect(st._sourceFields).toEqual(DOC.sourceFields);
  });
  it("top-level поле приоритетнее sourceFields (если шестой SHA начнёт отдавать его канонически)", () => {
    expect(detailToBcState({ ...DOC, project: "DTF" }).project).toBe("DTF");
  });
  it("не-строка не подставляется; документ без sourceFields даёт null и «»", () => {
    expect(detailToBcState({ ...DOC, sourceFields: { project: 42 } }).project).toBe("");
    const bare = detailToBcState({ ...DOC, sourceFields: undefined });
    expect(bare.project).toBe(""); expect(bare._sourceFields).toBeNull();
  });
});

describe("FE-021: запись — ГЛАВНОЕ, не затереть чужое", () => {
  it("пустая форма без наследия: sourceFields НЕ отправляется (критерий «пустое = поле отсутствует»)", () => {
    const doc = bcStateToDocument(base());
    expect("sourceFields" in doc).toBe(false);
  });
  it("новая форма с проектом: уходит ТОЛЬКО project (пустой subdomain не создаёт ключ)", () => {
    const doc = bcStateToDocument({ ...base(), project: "DTF", subdomain: "" });
    expect(doc.sourceFields).toEqual({ project: "DTF" });
  });
  it("НЕГАТИВНЫЙ КОНТРОЛЬ затирания: правка project сохраняет migration.sourceRef и sourceText", () => {
    const st = detailToBcState(DOC); st.project = "DTF";
    const sf = bcStateToDocument(st).sourceFields;
    expect(sf.project).toBe("DTF");
    expect(sf["migration.sourceRef"]).toEqual(DOC.sourceFields["migration.sourceRef"]);
    expect(sf.sourceText).toBe("# …");
  });
  it("очистка «—» УДАЛЯЕТ ключ project из унаследованного map, но не трогает остальные", () => {
    const st = detailToBcState(DOC); st.project = "";
    const sf = bcStateToDocument(st).sourceFields;
    expect("project" in sf).toBe(false);
    expect(sf["migration.sourceRef"]).toBeDefined();
  });
  it("subdomain обрезается до 120 и триммится; проект — без свободного ввода не проверяем тут (select в UI)", () => {
    const doc = bcStateToDocument({ ...base(), subdomain: "  " + "я".repeat(200) + "  " });
    expect(doc.sourceFields.subdomain.length).toBe(120);
    expect(BC_PROJECTS).toEqual(["XDiary", "Chat", "DTF"]);
  });
  it("ROUNDTRIP: форма → документ → форма без потерь", () => {
    const st = { ...base(), project: "XDiary", subdomain: "Интимное здоровье" };
    const back = detailToBcState({ ...DOC, sourceFields: bcStateToDocument(st).sourceFields });
    expect([back.project, back.subdomain]).toEqual(["XDiary", "Интимное здоровье"]);
  });
  it("всё очищено и наследовать нечего → sourceFields отсутствует (не пустой объект)", () => {
    const st = detailToBcState({ ...DOC, sourceFields: { project: "Chat" } }); st.project = "";
    expect("sourceFields" in bcStateToDocument(st)).toBe(false);
  });
});
