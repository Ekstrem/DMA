/**
 * Horizontal radio button group.
 * @param {{ name: string, options: {value:string, label:string}[], value: string, onChange: (v:string)=>void }} props
 */
export default function Radio({ name, options, value, onChange }) {
  return (
    <div className="flex flex-wrap gap-3">
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-1.5 cursor-pointer text-sm">
          <input
            type="radio"
            name={name}
            value={o.value}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
            className="accent-indigo-600"
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}
