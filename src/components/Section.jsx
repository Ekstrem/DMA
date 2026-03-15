const COLOR_MAP = {
  amber: "bg-amber-500 text-amber-950",
  teal: "bg-teal-600 text-white",
  indigo: "bg-indigo-600 text-white",
  rose: "bg-rose-600 text-white",
  emerald: "bg-emerald-600 text-white",
  violet: "bg-violet-600 text-white",
  sky: "bg-sky-600 text-white",
  orange: "bg-orange-500 text-white",
  slate: "bg-slate-700 text-white",
  cyan: "bg-cyan-600 text-white",
  fuchsia: "bg-fuchsia-600 text-white",
  lime: "bg-lime-600 text-white",
};

const SPAN_MAP = {
  1: "",
  2: "col-span-2",
  3: "col-span-3",
  4: "col-span-4",
};

/**
 * A colored-header card used as a canvas section.
 * Visually inspired by DDD-crew Miro canvases.
 */
export default function Section({ title, color = "slate", span = 1, children, hint }) {
  return (
    <div
      className={`${SPAN_MAP[span] || ""} border border-slate-300 rounded-lg overflow-hidden shadow-sm bg-white flex flex-col`}
    >
      <div className={`${COLOR_MAP[color] || COLOR_MAP.slate} px-3 py-2 flex items-center justify-between`}>
        <span className="font-semibold text-sm tracking-wide uppercase">{title}</span>
        {hint && (
          <span className="text-xs opacity-75 font-normal normal-case ml-2 truncate">
            {hint}
          </span>
        )}
      </div>
      <div className="p-3 flex-1 text-sm">{children}</div>
    </div>
  );
}
