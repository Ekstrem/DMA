import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  parseAttributes,
  attributesToText,
  normalizeVo,
  emptyVo,
} from "../lib/value-objects.js";
import { aggStateToDocument, detailToAggState } from "../lib/agg-api.js";
import { aggregatesOfContext, aggStateFromSnapshot } from "../lib/agg-from-snapshot.js";
import FIXTURE from "./fixtures/adc-03ddd-subset.json";
import ValueObjectsSection from "../canvases/ValueObjectsSection.jsx";
import Modal from "../components/Modal.jsx";

/**
 * Пожелание владельца 2026-12-10: объекты-значения на вкладке Aggregate — СГРУППИРОВАННО по объекту
 * (карточка = объект, внутри его атрибуты «имя + тип»), а добавление/редактирование — в МОДАЛЬНОМ окне.
 * Канон при этом не меняется: в API уходит `sourceProps` ТЕКСТОМ и `isRoot` (@AR e470a14a).
 *
 * Что тест НЕ проверяет: клики и сохранение через модальное окно (e2e @TE), живой roundtrip (после 5-го SHA).
 */

describe("К1: атрибуты ↔ текст sourceProps (детерминированно, без выдумывания)", () => {
  it("разбор «имя: тип» и обратная сборка", () => {
    const attrs = parseAttributes("product: string, role: string, timestamp: long");
    expect(attrs.map((a) => [a.name, a.type])).toEqual([["product", "string"], ["role", "string"], ["timestamp", "long"]]);
    expect(attributesToText(attrs)).toBe("product: string, role: string, timestamp: long");
  });

  it("фрагмент без типа остаётся как есть (тип не придумывается)", () => {
    const attrs = parseAttributes("sessions (int), totalMinutes");
    expect(attrs[0]).toMatchObject({ name: "sessions (int)", type: "" });
    expect(attrs[1]).toMatchObject({ name: "totalMinutes", type: "" });
    expect(attributesToText(attrs)).toBe("sessions (int), totalMinutes");
  });

  it("normalizeVo заполняет атрибуты из старого props и пересобирает текст", () => {
    const vo = normalizeVo({ _id: "v", name: "Message (AR)", props: "product: string, role: string", isRoot: "Да" });
    expect(vo.attributes).toHaveLength(2);
    expect(vo.props).toBe("product: string, role: string");
    expect(vo.isRoot).toBe("Да");
  });

  it("пустой объект-значение создаётся без атрибутов", () => {
    expect(emptyVo()).toMatchObject({ name: "", isRoot: "Нет", attributes: [], props: "" });
  });
});

describe("К2: API не меняется — sourceProps текстом, isRoot булево", () => {
  const base = () => ({
    name: "Message", createdWhen: "x", endsWhen: "", description: "d",
    valueObjects: [{ _id: "v1", name: "Message (AR)", isRoot: "Да", attributes: [{ _id: "a1", name: "product", type: "string" }, { _id: "a2", name: "role", type: "string" }], props: "product: string, role: string" }],
    transitions: [], invariants: [], policies: [], commands: [], events: [],
  });

  it("атрибуты формы → sourceProps текстом; attributes[] в API не уходят", () => {
    const doc = aggStateToDocument(base());
    expect(doc.valueObjects[0]).toEqual({ name: "Message (AR)", isRoot: true, sourceProps: "product: string, role: string" });
    expect("attributes" in doc.valueObjects[0]).toBe(false);
  });

  it("VO без атрибутов, но с текстом props — текст сохраняется", () => {
    const st = base();
    st.valueObjects = [{ _id: "v", name: "X", isRoot: "Нет", props: "a: int" }];
    expect(aggStateToDocument(st).valueObjects[0].sourceProps).toBe("a: int");
  });

  it("серверный документ → форма с атрибутами (roundtrip для сгруппированного вида)", () => {
    const back = detailToAggState({ aggregateDesignId: "id", designId: "d", version: 1, status: "Draft", name: "M", createdWhen: "x", valueObjects: [{ name: "Message (AR)", isRoot: true, sourceProps: "product: string, role: string" }] });
    expect(back.valueObjects[0].attributes.map((a) => a.name)).toEqual(["product", "role"]);
    expect(back.valueObjects[0].props).toBe("product: string, role: string");
  });

  it("снимок 03-ddd даёт атрибуты структурно (Message: 7 VO, у корня — свои атрибуты)", () => {
    const st = aggStateFromSnapshot(aggregatesOfContext(FIXTURE.items, "Сообщения (Messages) — чат-канал")[0]);
    expect(st.valueObjects).toHaveLength(7);
    const root = st.valueObjects.find((v) => v.isRoot === "Да");
    expect(root.name).toContain("Message (AR)");
    expect(root.attributes.length).toBeGreaterThanOrEqual(3);
    expect(root.attributes.every((a) => a.name)).toBe(true);
  });
});

describe("К3: РЕНДЕР — карточки по объектам и модальное окно", () => {
  const rows = [
    { _id: "v1", name: "Message (AR)", isRoot: "Да", attributes: [{ _id: "a1", name: "product", type: "string" }, { _id: "a2", name: "role", type: "string" }] },
    { _id: "v2", name: "Addressee (VO)", isRoot: "Нет", attributes: [{ _id: "a3", name: "items[]", type: "product: string" }] },
  ];

  it("каждый объект-значение — отдельная карточка со своими атрибутами; Root помечен", () => {
    const markup = renderToStaticMarkup(<ValueObjectsSection rows={rows} setRows={() => {}} />);
    expect(markup).toContain("Message (AR)");
    expect(markup).toContain("Addressee (VO)");
    expect(markup).toContain("Root");
    expect(markup).toContain("product");
    expect(markup).toContain("string");
    expect(markup).toContain("+ Объект-значение");
    // плоской таблицы с колонкой «Свойства» больше нет
    expect(markup).not.toContain("Свойства");
  });

  it("модальное окно: роль dialog, поля имени/корня/атрибутов и кнопки", () => {
    const markup = renderToStaticMarkup(
      <Modal open title="Объект-значение: Message (AR)" onClose={() => {}} onSave={() => {}}>
        <span>тело</span>
      </Modal>
    );
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain("Объект-значение: Message (AR)");
    expect(markup).toContain("Сохранить");
    expect(markup).toContain("Отмена");
    expect(markup).toContain("тело");
  });

  it("закрытое модальное окно не рендерится вовсе", () => {
    expect(renderToStaticMarkup(<Modal open={false} title="x" onClose={() => {}} onSave={() => {}}>t</Modal>)).toBe("");
  });
});
