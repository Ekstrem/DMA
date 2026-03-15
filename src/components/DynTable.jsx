import { uid } from "../lib/uid";

/**
 * Editable table with dynamic rows.
 *
 * @param {{
 *   columns: { key: string, label: string, placeholder?: string, type?: 'text'|'select', options?: string[], width?: string }[],
 *   rows: object[],
 *   setRows: (rows: object[]) => void,
 *   addLabel?: string
 * }} props
 */
export default function DynTable({ columns, rows, setRows, addLabel = "+ Добавить" }) {
  const addRow = () => {
    const empty = { _id: uid() };
    columns.forEach((c) => (empty[c.key] = ""));
    setRows([...rows, empty]);
  };

  const update = (idx, key, val) => {
    const next = [...rows];
    next[idx] = { ...next[idx], [key]: val };
    setRows(next);
  };

  const remove = (idx) => setRows(rows.filter((_, i) => i !== idx));

  return (
    <div>
      <table className="w-full text-xs">
        <thead>
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                className="text-left pb-1 pr-2 text-slate-500 font-medium"
                style={c.width ? { width: c.width } : {}}
              >
                {c.label}
              </th>
            ))}
            <th className="w-6" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={row._id || i} className="group">
              {columns.map((c) => (
                <td key={c.key} className="pr-1 pb-1">
                  {c.type === "select" ? (
                    <select
                      value={row[c.key]}
                      onChange={(e) => update(i, c.key, e.target.value)}
                      className="w-full border border-slate-200 rounded px-1.5 py-1 text-xs
                        bg-slate-50 focus:outline-none focus:ring-1 focus:ring-indigo-400"
                    >
                      <option value="">—</option>
                      {c.options.map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      value={row[c.key]}
                      onChange={(e) => update(i, c.key, e.target.value)}
                      placeholder={c.placeholder || ""}
                      className="w-full border border-slate-200 rounded px-1.5 py-1 text-xs
                        bg-slate-50 focus:outline-none focus:ring-1 focus:ring-indigo-400"
                    />
                  )}
                </td>
              ))}
              <td className="pb-1">
                <button
                  onClick={() => remove(i)}
                  className="opacity-0 group-hover:opacity-100 text-rose-400
                    hover:text-rose-600 text-xs px-1 transition-opacity"
                  title="Удалить"
                >
                  ✕
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button
        onClick={addRow}
        className="mt-1 text-xs text-indigo-600 hover:text-indigo-800 font-medium"
      >
        {addLabel}
      </button>
    </div>
  );
}
