import { describe, it, expect } from "vitest";
import { aggStateFromSnapshot } from "../lib/agg-from-snapshot.js";
import { aggregatesOfContext } from "../lib/agg-from-snapshot.js";
import FIXTURE from "./fixtures/adc-03ddd-subset.json";
import { aggStateToDocument } from "../lib/agg-api.js";
import { aggToMd } from "../lib/markdown";

/**
 * Агрегат, заполненный из снимка 03-ddd, обязан вести себя как обычный документ каркаса:
 * (а) «↓ Скачать .md» даёт осмысленный markdown, (б) документ для команды Start собирается
 * без выдуманных полей. Иначе кнопки на вкладке 2 «работают», но результат пустой.
 *
 * Что тест НЕ проверяет: качество исходных документов 03-ddd и живую отправку на стенд
 * (её проверяю прогоном в браузере, отдельно).
 */
const AGG = aggregatesOfContext(FIXTURE.items, "Сообщения (Messages) — чат-канал")[0];
const STATE = aggStateFromSnapshot(AGG);

describe("agrégat из снимка → документ и экспорт", () => {
  it("markdown-экспорт содержит имя, команды и события (а не пустой шаблон)", () => {
    const md = aggToMd(STATE);
    expect(md).toContain("Message (Сообщение)");
    expect(md).toContain("SendMessage");
    expect(md).toContain("MessageSent");
    expect(md.length).toBeGreaterThan(500);
  });

  it("документ для команды: name/createdWhen заполнены, VO/переходы/команды/события не пусты", () => {
    const doc = aggStateToDocument(STATE);
    expect(doc.name).toBe("Message (Сообщение)");
    expect(doc.createdWhen).toBeTruthy();
    expect(doc.valueObjects.length).toBeGreaterThan(0);
    expect(doc.transitions.length).toBe(3);
    expect(doc.commands.map((c) => c.name)).toEqual(["SendMessage", "AddAttachment", "ReadMessage"]);
    expect(doc.events[0]).toMatchObject({ name: "MessageSent", when: "После SendMessage" });
    // служебные пометки разбора в документ не уходят
    expect(doc).not.toHaveProperty("_snapshotNotes");
    expect(doc).not.toHaveProperty("_fromSnapshot");
    expect(JSON.stringify(doc)).not.toContain("_origin");
  });

  it("поля, которых нет в документе, остаются пустыми, а не додуманными", () => {
    const doc = aggStateToDocument(STATE);
    expect(doc.events.every((e) => (e.changedVo ?? []).length === 0)).toBe(true);
    expect(doc.concurrency).toBe("");
    expect(doc.onePerClient).toBe(null); // «не указано» → null, не false
  });
});
