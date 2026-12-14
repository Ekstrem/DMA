import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { snapshotAggregatesOf, aggregatesOfContext, aggStateFromSnapshot, tableOf, sectionOf } from "../lib/agg-from-snapshot.js";
import FIXTURE from "./fixtures/adc-03ddd-subset.json";
import AggregateCanvas from "../canvases/AggregateCanvas.jsx";

/**
 * Вкладка 2 показывает агрегат выбранного контекста как ФОРМУ, заполненную из снимка 03-ddd
 * (материализованное представление). Требование владельца 2026-12-10 18:2x: «не смог посмотреть
 * агрегат Message» — до этого форма была пустой, а снимок вообще не читался.
 *
 * Что тест НЕ проверяет: полноту переноса произвольных документов 03-ddd (форматы разделов различаются)
 * и качество данных в самих документах; проверяется один реальный агрегат (Message) и правила разбора.
 */

const MSG_CTX = "Сообщения (Messages) — чат-канал";

describe("К1: агрегат Message из снимка раскладывается по секциям формы (без выдумывания)", () => {
  // разбор проверяем на ФИКСТУРЕ 03-ddd: живой снимок ADC пересобирается (@DO e76cfa8) и разделов 03-ddd в нём нет
  const list = aggregatesOfContext(FIXTURE.items, MSG_CTX);
  const state = aggStateFromSnapshot(list[0]);

  it("контекст реестра находит агрегат снимка (точное имя и с суффиксом «— чат-канал»)", () => {
    expect(list).toHaveLength(1);
    expect(list[0].contextDir).toBe("BC-Messages");
    expect(state).not.toBeNull();
    expect(state._fromSnapshot).toBe(true);
  });

  it("имя/жизненный цикл — из секции «1. Name», без markdown-разметки", () => {
    expect(state.name).toBe("Message (Сообщение)");
    expect(state.createdWhen).toBe("агент отправляет сообщение."); // текст документа как есть
    // «Завершается когда: — (не удаляется)» — ведущий прочерк снят, смысл сохранён
    expect(state.endsWhen).toBe("(не удаляется).");
  });

  it("Value Objects — по строкам таблицы состава, корень помечен (AR) и не выдуман", () => {
    expect(state.valueObjects.length).toBeGreaterThanOrEqual(2);
    const root = state.valueObjects.find((v) => /\(AR\)/.test(v.name));
    expect(root?.isRoot).toBe("Да");
    expect(state.valueObjects.filter((v) => v.isRoot === "Да")).toHaveLength(1);
    expect(state.valueObjects.every((v) => v.props.length > 0)).toBe(true);
  });

  it("переходы/инварианты/политики/команды/события — из одноимённых секций", () => {
    expect(state.transitions.map((t) => t.command)).toEqual(["SendMessage", "AddAttachment", "ReadMessage"]);
    expect(state.transitions[1]).toMatchObject({ from: "—", to: "добавляет в attachments" });
    expect(state.invariants).toHaveLength(5);
    expect(state.invariants[0].text).toMatch(/^1\. text не пустой, ≤ 32 КБ \(при SendMessage\)$/);
    expect(state.policies).toHaveLength(4);
    expect(state.policies[0].text).toMatch(/^Откат часов — триггер: timestamp меньше последнего в чате; действие: поднять до последний \+ 1 \+ предупредить$/);
    expect(state.commands.map((c) => c.name)).toEqual(["SendMessage", "AddAttachment", "ReadMessage"]);
    expect(state.commands[0].inputVo).toBe(""); // «Входные VO» — имена VO, а не аргументы метода
    expect(state.commands[0].description).toBe("создать сообщение — аргументы: product, role, to, text, attachments?, replyTo?, extendedFields?");
    expect(state.events.map((e) => e.name)).toEqual(["MessageSent", "AttachmentAdded", "MessageRead"]);
    expect(state.events[0].when).toBe("После SendMessage");
    expect(state.events[0].changedVo).toBe(""); // столбца «изменённые VO» в документе нет — не выдумываем
  });

  it("Throughput/Size — свободный текст документа как есть («Не измерено.» не превращается в число)", () => {
    expect(state.tps).toBe("Не измерено.");
    expect(state.eventsPerLife).toBe("Не измерено.");
    expect(state.concurrency).toBe("");
  });
});

describe("К2: правила разбора — markdown-таблица и отсутствующие секции не ломают форму", () => {
  it("tableOf: строка-разделитель пропускается, акценты и backticks убираются; одиночный заголовок — не таблица", () => {
    expect(tableOf("| A | B |\n|---|---|\n| `x` | **y** |")).toEqual([["A", "B"], ["x", "y"]]);
    expect(tableOf("| A | B |\n|---|---|")).toEqual([]);
    expect(tableOf("просто текст")).toEqual([]);
  });

  it("sectionOf ищет секцию по номеру, а не по подписи (подписи в документах различаются)", () => {
    const agg = { sectionNames: ["1. Имя", "3. State Transitions"], sourceText: { "1. Имя": "- **Имя:** X.", "3. State Transitions": "| М | Из | В |\n|---|---|---|\n| Go | A | B |" } };
    expect(sectionOf(agg, "name")).toContain("Имя");
    expect(aggStateFromSnapshot(agg).transitions).toEqual([{ _id: "tr-0", from: "A", command: "Go", to: "B" }]);
  });

  it("документ без таблиц: форма не заполняется выдуманными строками, текст уходит в _snapshotNotes", () => {
    const agg = { contextDir: "BC-X", aggregateName: "XAgg", sectionNames: ["4. Enforced Invariants"], sourceText: { "4. Enforced Invariants": "Только пояснение без таблицы." } };
    const st = aggStateFromSnapshot(agg);
    expect(st.invariants).toEqual([]);
    expect(st.name).toBe("XAgg"); // имя берётся из метаданных снимка
    expect(st._snapshotNotes.map((n) => n.text)).toEqual(["Только пояснение без таблицы."]);
  });

  it("пустой контекст → пустой список (форма остаётся пустой, ничего не подставляем)", () => {
    expect(snapshotAggregatesOf("")).toEqual([]);
    expect(snapshotAggregatesOf("Нет такого контекста")).toEqual([]);
    expect(aggStateFromSnapshot(null)).toBeNull();
  });
});

describe("К3: РЕНДЕР формы с агрегатом Message (то, что видит пользователь)", () => {
  const state = aggStateFromSnapshot(aggregatesOfContext(FIXTURE.items, MSG_CTX)[0]);
  const markup = renderToStaticMarkup(<AggregateCanvas data={state} setData={() => {}} />);

  it("в форме видно данные агрегата: имя, команды, события, инварианты", () => {
    for (const marker of ["Message (Сообщение)", "SendMessage", "MessageSent", "ReadMessage", "Откат часов"]) {
      expect(markup, `нет: ${marker}`).toContain(marker);
    }
  });

  // FE-017 (пожелание владельца): переходы/команды/события — карточками с модальным редактором,
  // поэтому плейсхолдеры живут в модальном окне, а на экране — сводки карточек и кнопки
  it("команды/события/переходы показаны карточками с кнопками правки, а не текстом документа", () => {
    expect(markup).toContain("Изменить");
    expect(markup).toContain("+ Команда");
    expect(markup).toContain("+ Событие");
    expect(markup).toContain("+ Переход");
    expect(markup).toContain("SendMessage"); // сводка карточки команды
    expect(markup).toContain("MessageSent"); // сводка карточки события
    expect(markup).not.toContain('placeholder="CommandName"'); // поля — только в модальном окне
  });
});
