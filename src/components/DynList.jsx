import { uid } from "../lib/uid";

/**
 * Editable list of text items with add/remove.
 *
 * @param {{
 *   items: { _id: string, text: string }[],
 *   setItems: (items: object[]) => void,
 *   placeholder?: string
 * }} props
 */
export default function DynList({ items, setItems, placeholder = "Введите значение" }) {
  const add = () => setItems([...items, { _id: uid(), text: "" }]);

  const update = (i, val) => {
    const n = [...items];
    n[i] = { ...n[i], text: val };
    setItems(n);
  };

  const remove = (i) => setItems(items.filter((_, idx) => idx !== i));

  return (
    <div className="space-y-1">
      {items.map((item, i) => (
        <div key={item._id || i} className="flex gap-1 group">
          <input
            value={item.text}
            onChange={(e) => update(i, e.target.value)}
            placeholder={placeholder}
            className="flex-1 border border-slate-200 rounded px-2 py-1 text-xs
              bg-slate-50 focus:outline-none focus:ring-1 focus:ring-indigo-400"
          />
          <button
            onClick={() => remove(i)}
            className="opacity-0 group-hover:opacity-100 text-rose-400
              hover:text-rose-600 text-xs px-1 transition-opacity"
          >
            ✕
          </button>
        </div>
      ))}
      <button onClick={add} className="text-xs text-indigo-600 hover:text-indigo-800 font-medium">
        + Добавить
      </button>
    </div>
  );
}
