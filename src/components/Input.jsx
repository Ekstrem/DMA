/**
 * Styled text input matching canvas aesthetic.
 * Принимает pass-through атрибуты (id, data-*, aria-*): нужно для label-связки и для проверок,
 * которые ищут поле по data-field, а не по тексту вокруг.
 */
export default function Input({ value, onChange, placeholder, className = "", ...rest }) {
  return (
    <input
      {...rest}
      className={`w-full border border-slate-200 rounded px-2 py-1.5 text-sm
        focus:outline-none focus:ring-1 focus:ring-indigo-400 bg-slate-50 ${className}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
    />
  );
}
