import { describe, it, expect } from "vitest";
import { aggStateFromSnapshot } from "../lib/agg-from-snapshot.js";
import { aggregatesOfContext } from "../lib/agg-from-snapshot.js";
import FIXTURE from "./fixtures/adc-03ddd-subset.json";

/**
 * 2026-12-11, @AR 4fa858fa «MIGRATION ADC EXECUTED, migration as-is». Живой документ Message на стенде
 * (49afd4fc, Draft v2): valueObjects = 1 (только корень), transitions = 0. В исходнике 03-ddd — 7 VO
 * с атрибутами и типами. Причина — парсер migrate_adc.py (22d3b27): ищет список `- **Name**`, а VO
 * Message лежат в ТАБЛИЦЕ «Entity/VO Name | Атрибут | Тип»; имя содержит суффикс «(AR)»/«(VO)»;
 * атрибуты кладутся пустыми ('attributes': []), sourceProps не передаётся.
 *
 * Этот тест фиксирует, что клиентский парсер на ТОМ ЖЕ исходном тексте даёт полную картину — то есть
 * данные в 03-ddd ЕСТЬ, и их потеря при миграции не является «as-is». Правила разбора канонизированы
 * @AR в legacy-parse-rules.md (52026ee).
 */
describe("03-ddd → форма: Message разбирается полностью (сверка с потерями миграции 4fa858fa)", () => {
  const st = aggStateFromSnapshot(aggregatesOfContext(FIXTURE.items, "Сообщения (Messages) — чат-канал")[0]);

  it("7 объектов-значений, не 1: имена с суффиксами (AR)/(VO) сохраняются", () => {
    expect(st.valueObjects).toHaveLength(7);
    expect(st.valueObjects.map((v) => v.name)).toEqual(
      expect.arrayContaining(["Message (AR)", "Addressee (VO)", "Text (VO)", "Attachment (VO)", "Reply (VO)", "ExtendedFields (VO)", "ReadReceipt (VO)"])
    );
  });

  it("у корня — атрибуты с типами из таблицы (product/role/timestamp), не пустой список", () => {
    const root = st.valueObjects.find((v) => v.isRoot === "Да");
    expect(root.name).toBe("Message (AR)");
    expect(root.attributes.map((a) => [a.name, a.type])).toEqual(
      expect.arrayContaining([["product", "string"], ["role", "string"], ["timestamp", "long"]])
    );
    expect(root.props).toContain("product: string");
  });

  it("ровно один корень; переходы и команды разбираются", () => {
    expect(st.valueObjects.filter((v) => v.isRoot === "Да")).toHaveLength(1);
    expect(st.transitions.length).toBeGreaterThan(0);
    expect(st.commands.length).toBeGreaterThan(0);
    expect(st.events.length).toBeGreaterThan(0);
  });
});
