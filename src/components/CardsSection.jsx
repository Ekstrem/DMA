import { useState } from "react";
import RowEditorModal from "../components/RowEditorModal";

/**
 * Коллекция строк в виде КАРТОЧЕК с модальным редактором (FE-017, пожелание владельца 2026-12-10):
 * вместо построчной таблицы — карточка на элемент (заголовок = короткая сводка), правка/удаление
 * на карточке, добавление — кнопкой, сам редактор — в модальном окне.
 *
 * Канон не меняется: наружу уходят те же строки, только собранные через диалог.
 * `fields` — { key, label, placeholder, type?: 'text'|'select', options? }; `summary(row)` — текст заголовка карточки.
 */
const uid = () => Math.random().toString(36).slice(2, 9);

export default function CardsSection({ rows, setRows, fields, summary, addLabel = "+ Добавить", emptyLabel = "(пусто)" }) {
  const [editing, setEditing] = useState(null); // { index, row }
  const list = rows ?? [];

  const blank = () => {
    const row = { _id: uid() };
    fields.forEach((f) => (row[f.key] = f.type === "select" ? (f.options?.[0] ?? "") : ""));
    return row;
  };
  const openNew = () => setEditing({ index: -1, row: blank() });
  const openEdit = (i) => setEditing({ index: i, row: list[i] });
  const save = (row) => {
    if (editing.index >= 0) setRows(list.map((r, i) => (i === editing.index ? row : r)));
    else setRows([...list, row]);
    setEditing(null);
  };
  const remove = (i) => setRows(list.filter((_, idx) => idx !== i));

  return (
    <div>
      <div className="grid grid-cols-1 gap-1.5">
        {list.map((row, i) => (
          <div key={row._id || i} className="border border-slate-200 rounded-lg bg-slate-50/60 px-2 py-1.5 flex items-start gap-2">
            <span className="text-xs text-slate-800 flex-1 break-words">{summary(row) || emptyLabel}</span>
            <button onClick={() => openEdit(i)} className="text-[11px] text-indigo-600 hover:text-indigo-800 shrink-0" title="Изменить">
              Изменить
            </button>
            <button onClick={() => remove(i)} className="text-[11px] text-rose-500 hover:text-rose-700 shrink-0" title="Удалить">
              ✕
            </button>
          </div>
        ))}
      </div>
      <button onClick={openNew} className="mt-1.5 text-xs text-indigo-600 hover:text-indigo-800 font-medium">
        {addLabel}
      </button>
      {editing && (
        <RowEditorModal
          open
          title={editing.index >= 0 ? "Изменить запись" : "Новая запись"}
          fields={fields}
          draft={editing.row}
          onClose={() => setEditing(null)}
          onSave={save}
        />
      )}
    </div>
  );
}
