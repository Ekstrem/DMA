import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import CardsSection from "../components/CardsSection.jsx";
import RowEditorModal from "../components/RowEditorModal.jsx";

/**
 * FE-017 (пожелание владельца 2026-12-10: «да, переводи»): переходы, команды и события вкладки Aggregate
 * показываются КАРТОЧКАМИ (сводка + «Изменить»/«✕»), добавление и правка — в МОДАЛЬНОМ окне.
 * Данные и канон не меняются: наружу уходят те же строки.
 *
 * Что тест НЕ проверяет: клики (e2e @TE) и живое сохранение (после пересборки MV).
 */
const fields = [
  { key: "name", label: "Команда", placeholder: "CommandName" },
  { key: "inputVo", label: "Входные VO", placeholder: "Root, Message" },
  { key: "description", label: "Описание", placeholder: "Что делает" },
];

describe("FE-017: карточки + модальное окно для строк коллекции", () => {
  const rows = [
    { _id: "1", name: "SendMessage", inputVo: "Root", description: "создать сообщение" },
    { _id: "2", name: "ReadMessage", inputVo: "", description: "" },
  ];
  const summary = (r) => `${r.name}${r.inputVo ? ` (${r.inputVo})` : ""}${r.description ? ` — ${r.description}` : ""}`;

  it("каждая строка — карточка со сводкой и кнопками правки/удаления, полей ввода на экране нет", () => {
    const markup = renderToStaticMarkup(<CardsSection rows={rows} setRows={() => {}} fields={fields} summary={summary} addLabel="+ Команда" />);
    expect(markup).toContain("SendMessage (Root) — создать сообщение");
    expect(markup).toContain("ReadMessage");
    expect(markup).toContain("Изменить");
    expect(markup).toContain("✕");
    expect(markup).toContain("+ Команда");
    expect(markup).not.toContain('placeholder="CommandName"');
  });

  it("пустая коллекция показывает только кнопку добавления", () => {
    const markup = renderToStaticMarkup(<CardsSection rows={[]} setRows={() => {}} fields={fields} summary={summary} addLabel="+ Команда" />);
    expect(markup).toContain("+ Команда");
    expect(markup).not.toContain("Изменить");
  });

  it("модальное окно строки: поля по описанию, select поддерживается, кнопки на месте", () => {
    const markup = renderToStaticMarkup(
      <RowEditorModal
        open
        title="Изменить запись"
        fields={[...fields, { key: "action", label: "Действие", type: "select", options: ["INSERT", "UPDATE"] }]}
        draft={{ _id: "1", name: "X", inputVo: "", description: "", action: "UPDATE" }}
        onClose={() => {}}
        onSave={() => {}}
      />
    );
    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('placeholder="CommandName"');
    expect(markup).toContain("INSERT");
    expect(markup).toContain("Сохранить");
    expect(markup).toContain("Отмена");
  });
});
