import { useState } from "react";
import Modal from "../components/Modal";
import Input from "../components/Input";
import { attributesToText, normalizeVo, emptyVo, emptyAttribute } from "../lib/value-objects";

/**
 * «Объекты-значения» вкладки Aggregate — СГРУППИРОВАННО по объекту (пожелание владельца 2026-12-10):
 * вместо плоских строк-атрибутов каждый объект-значение — карточка со своими атрибутами
 * (имя + тип), добавление и редактирование — в МОДАЛЬНОМ окне.
 *
 * Канон не меняется: в API уходит `sourceProps` ТЕКСТОМ («attr: type, attr2: type2») и `isRoot`
 * (вердикт @AR e470a14a: `attributes[]` не заполняем, разбивку подтверждает человек). Группировка и
 * структурированные атрибуты живут только в форме; текст собирается детерминированно.
 *
 * Что блок НЕ делает: не придумывает типы и не разбивает свободный текст, который не похож на
 * «имя: тип» — такой атрибут показывается одной строкой как есть.
 */
function VoEditor({ open, initial, onClose, onSave }) {
  const [draft, setDraft] = useState(initial);
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const setAttr = (i, patch) => set({ attributes: draft.attributes.map((a, idx) => (idx === i ? { ...a, ...patch } : a)) });
  const addAttr = () => set({ attributes: [...draft.attributes, emptyAttribute()] });
  const removeAttr = (i) => set({ attributes: draft.attributes.filter((_, idx) => idx !== i) });
  return (
    <Modal
      open={open}
      title={initial.name ? `Объект-значение: ${initial.name}` : "Новый объект-значение"}
      onClose={onClose}
      onSave={() => onSave({ ...draft, props: attributesToText(draft.attributes) })}
      wide
    >
      <div className="grid grid-cols-2 gap-3">
        <label className="block">
          <span className="text-xs text-slate-500">Имя объекта-значения</span>
          <Input value={draft.name} onChange={(v) => set({ name: v })} placeholder="Например, Message (AR)" />
        </label>
        <label className="flex items-end gap-2 text-xs text-slate-600 pb-1.5">
          <input type="checkbox" checked={draft.isRoot === "Да"} onChange={(e) => set({ isRoot: e.target.checked ? "Да" : "Нет" })} />
          корень агрегата (Root)
        </label>
      </div>
      <div>
        <div className="text-xs text-slate-500 mb-1">Атрибуты</div>
        <div className="space-y-1">
          {draft.attributes.map((a, i) => (
            <div key={a._id} className="flex gap-1 items-center">
              <Input value={a.name} onChange={(v) => setAttr(i, { name: v })} placeholder="имя атрибута" className="flex-1" />
              <Input value={a.type} onChange={(v) => setAttr(i, { type: v })} placeholder="тип (string, int…)" className="flex-1" />
              <button onClick={() => removeAttr(i)} className="text-rose-400 hover:text-rose-600 text-xs px-1" title="Удалить атрибут">
                ✕
              </button>
            </div>
          ))}
          {draft.attributes.length === 0 && <div className="text-xs text-slate-400">Атрибутов пока нет.</div>}
        </div>
        <button onClick={addAttr} className="mt-1 text-xs text-indigo-600 hover:text-indigo-800 font-medium">
          + атрибут
        </button>
      </div>
    </Modal>
  );
}

export default function ValueObjectsSection({ rows, setRows }) {
  const [editing, setEditing] = useState(null); // { index, vo }
  const list = (rows ?? []).map(normalizeVo);

  const openNew = () => setEditing({ index: -1, vo: emptyVo() });
  const openEdit = (i) => setEditing({ index: i, vo: list[i] });
  const save = (vo) => {
    if (editing.index >= 0) setRows(rows.map((r, i) => (i === editing.index ? vo : r)));
    else setRows([...(rows ?? []), vo]);
    setEditing(null);
  };
  const remove = (i) => setRows(rows.filter((_, idx) => idx !== i));

  return (
    <div>
      <div className="grid grid-cols-2 gap-2">
        {list.map((vo, i) => (
          <div key={vo._id || i} className="border border-slate-200 rounded-lg bg-slate-50/60">
            <div className="px-2 py-1.5 flex items-center gap-2 border-b border-slate-200">
              <span className="font-medium text-xs text-slate-800 truncate">{vo.name || "(без имени)"}</span>
              {vo.isRoot === "Да" && <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-medium">Root</span>}
              <span className="flex-1" />
              <button onClick={() => openEdit(i)} className="text-[11px] text-indigo-600 hover:text-indigo-800" title="Изменить объект-значение">
                Изменить
              </button>
              <button onClick={() => remove(i)} className="text-[11px] text-rose-500 hover:text-rose-700" title="Удалить объект-значение">
                ✕
              </button>
            </div>
            <div className="px-2 py-1">
              {vo.attributes.length === 0 ? (
                <div className="text-[11px] text-slate-400">атрибуты не заданы</div>
              ) : (
                <table className="w-full text-[11px]">
                  <tbody>
                    {vo.attributes.map((a) => (
                      <tr key={a._id}>
                        <td className="text-slate-700 py-0.5 pr-2">{a.name}</td>
                        <td className="text-slate-500 py-0.5 font-mono">{a.type || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        ))}
      </div>
      <button onClick={openNew} className="mt-2 text-xs text-indigo-600 hover:text-indigo-800 font-medium">
        + Объект-значение
      </button>
      {editing && <VoEditor open initial={editing.vo} onClose={() => setEditing(null)} onSave={save} />}
    </div>
  );
}
