import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { bcStateToDocument } from "../lib/commands-api.js";
import { detailToBcState } from "../lib/registry-api.js";
import { initBC } from "../lib/schema.js";

/**
 * ИСТОРИЯ ВОПРОСА (ответ на @AR f968b48b «UI @FE имеет тот же дефект при правке sourceFields»).
 *
 * ДО FE-021 (2026-12-11, PR #48): клиент НЕ мог править sourceFields — полей в форме не было,
 * _sourceFields в форму не попадал, sourceFields не уходили никогда. Утверждение @AR не подтверждалось.
 *
 * ПОСЛЕ FE-021: поля «Проект»/«Субдомен» владельца модели ЕСТЬ (канон 1-bbc «заполняется владельцем»),
 * и клиент правит sourceFields. Значит дефект noop-Save (f968b48b, шестой SHA п.в) ТЕПЕРЬ ДОСТИГАЕТ UI:
 * для СУЩЕСТВУЮЩЕГО документа правка полей владельца молча не применится, пока сервис не применяет
 * diff sourceFields при неизменном canonical. Для НОВОГО документа (Start) работает сразу.
 *
 * Этот файл фиксирует НОВОЕ состояние; поведение маппинга подробно — в bc-owner-fields.test.js.
 */
const DOC = {
  id: "c1", designId: "d1", name: "Board", purpose: "p", classification: "Core", role: "Execution", status: "Published", version: 2,
  inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [],
  sourceFields: { project: "Chat", sourceRef: "Chat/03-ddd/BC-Board" }, updatedAt: "2026-12-11T10:00:00Z",
};

describe("BCC sourceFields в UI: состояние после FE-021 (было «не правит» — стало «правит»)", () => {
  it("при чтении _sourceFields попадает в форму целиком, project/subdomain — из него", () => {
    const st = detailToBcState(DOC);
    expect(st._sourceFields).toEqual(DOC.sourceFields);
    expect(st.project).toBe("Chat");
  });

  it("поля «Проект»/«Субдомен» ЕСТЬ на вкладке 1 (select без свободного ввода + текст)", () => {
    const src = readFileSync(new URL("../canvases/BoundedContextCanvas.jsx", import.meta.url), "utf8");
    expect(src).toMatch(/data-field="project"/);
    expect(src).toMatch(/<select[\s\S]*?data-field="project"/);
    expect(src).toMatch(/data-field="subdomain"/);
    expect(src).toMatch(/BC_PROJECTS/);
  });

  it("поля лежат ВНУТРИ секции «1. Имя контекста»; нумерация секций 1–10 не тронута", () => {
    const src = readFileSync(new URL("../canvases/BoundedContextCanvas.jsx", import.meta.url), "utf8");
    const nums = [...src.matchAll(/title="(\d+)\. /g)].map((m) => Number(m[1])).sort((a, b) => a - b);
    expect(nums).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const i1 = src.indexOf('title="1. Имя контекста"');
    const i2 = src.indexOf('title="2. Назначение"');
    const f = src.indexOf("<ProjectSubdomainFields");
    expect(f).toBeGreaterThan(i1);
    expect(f).toBeLessThan(i2);
  });

  it("ГРАНИЦА (достижима после FE-021): правка полей владельца уходит в sourceFields — до шестого SHA live-сохранение существующего документа молча не применится", () => {
    const st = detailToBcState(DOC);
    st.project = "DTF";
    expect(bcStateToDocument(st).sourceFields.project).toBe("DTF"); // уходит; применит ли сервис — вопрос сервиса
  });

  it("пустая новая форма по-прежнему не отправляет sourceFields", () => {
    expect("sourceFields" in bcStateToDocument(initBC())).toBe(false);
  });
});
