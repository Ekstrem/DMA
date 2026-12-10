import { useEffect, useState } from "react";
import Modal from "./Modal";

/**
 * Редактор ОДНОЙ строки коллекции в модальном окне (FE-017, пожелание владельца 2026-12-10:
 * «переводи» остальные табличные секции — переходы, команды, события — на карточки + модальные окна).
 *
 * `fields` — описание полей в стиле DynTable: { key, label, placeholder, type: 'text'|'select', options }.
 * Изменения применяются только по «Сохранить»: черновик живёт локально.
 */
export default function RowEditorModal({ open, title, fields, draft, onClose, onSave }) {
  const [state, setState] = useState(draft);
  useEffect(() => {
    if (open) setState(draft);
  }, [open, draft]);
  const set = (key, value) => setState((s) => ({ ...s, [key]: value }));

  return (
    <Modal open={open} title={title} onClose={onClose} onSave={() => onSave(state)}>
      {fields.map((f) => (
        <label key={f.key} className="block">
          <span className="text-xs text-slate-500">{f.label}</span>
          {f.type === "select" ? (
            <select
              value={state?.[f.key] ?? ""}
              onChange={(e) => set(f.key, e.target.value)}
              className="w-full border border-slate-200 rounded px-2 py-1.5 text-sm bg-slate-50 focus:outline-none focus:ring-1 focus:ring-indigo-400"
            >
              <option value="">—</option>
              {(f.options || []).map((o) => (
                <option key={o} value={o}>{o}</option>
              ))}
            </select>
          ) : (
            <input
              value={state?.[f.key] ?? ""}
              onChange={(e) => set(f.key, e.target.value)}
              placeholder={f.placeholder || ""}
              className="w-full border border-slate-200 rounded px-2 py-1.5 text-sm bg-slate-50 focus:outline-none focus:ring-1 focus:ring-indigo-400"
            />
          )}
        </label>
      ))}
    </Modal>
  );
}
