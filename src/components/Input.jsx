/**
 * Styled text input matching canvas aesthetic.
 */
export default function Input({ value, onChange, placeholder, className = "" }) {
  return (
    <input
      className={`w-full border border-slate-200 rounded px-2 py-1.5 text-sm
        focus:outline-none focus:ring-1 focus:ring-indigo-400 bg-slate-50 ${className}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
    />
  );
}
