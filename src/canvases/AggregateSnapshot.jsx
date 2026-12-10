import { Section } from "../components";
import { marked } from "marked";

/**
 * Вкладка «2. Aggregate» — агрегаты из снимка «как есть» (FE-011, решение владельца 2026-12-10 10:40:
 * «контексты и агрегаты минимум» на Pages). Снимок adc-aggregates.snapshot.json: contextName, aggregateName,
 * profile, sectionNames[], sourceText{секция → markdown}. Каноническую ADC-структуру (initAgg) подтверждает
 * человек (6cca7d9e) — клиент её НЕ выдумывает: показывает исходные секции, ничего не раскладывая по полям формы.
 */
export default function AggregateSnapshot({ aggregates, selectedKey, onSelect }) {
  const selected = aggregates.find((a) => a.aggregateName === selectedKey) ?? aggregates[0];

  return (
    <div className="grid grid-cols-3 gap-3">
      <Section title="2. Aggregate — снимок 03-ddd" color="amber" span={1} hint="«Как есть»: canonical структуру подтверждает человек">
        <div className="border border-slate-200 rounded-lg overflow-hidden max-h-[70vh] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 sticky top-0">
              <tr>
                <th className="px-2 py-2 text-left text-slate-500 font-medium">Контекст / Агрегат</th>
                <th className="px-2 py-2 text-left text-slate-500 font-medium">Профиль</th>
              </tr>
            </thead>
            <tbody>
              {aggregates.map((a) => {
                const active = a.aggregateName === selected?.aggregateName;
                return (
                  <tr
                    key={`${a.contextDir}/${a.aggregateName}`}
                    onClick={() => onSelect(a.aggregateName)}
                    className={`border-t border-slate-100 cursor-pointer ${active ? "bg-amber-50" : "hover:bg-slate-50"}`}
                  >
                    <td className="px-2 py-2">
                      <div className="font-medium">{a.aggregateName}</div>
                      <div className="text-slate-400 text-[11px]">{a.contextName}</div>
                    </td>
                    <td className="px-2 py-2 text-slate-500">{a.profile || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-2 text-xs text-slate-400">Агрегатов: {aggregates.length} · источник: 03-ddd/BC-*/02-aggregate-canvas.md</div>
      </Section>

      <div className="col-span-2 space-y-3">
        {selected && (
          <>
            <Section title={`${selected.aggregateName} — ${selected.contextName}`} color="indigo" hint={selected.profile || "профиль не указан"}>
              <div className="text-xs text-slate-500">
                Контекст: <span className="font-mono">{selected.contextDir}</span> · секций: {selected.sectionNames.length}
              </div>
            </Section>
            {selected.sectionNames.map((name) => (
              <Section key={name} title={name} color="slate">
                <div
                  // typography-плагина в проекте нет — стили задаются явно на arbitrary variants (без новой зависимости)
                  className="text-sm text-slate-800 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0 [&_h1]:text-base [&_h1]:font-semibold [&_h1]:mt-2 [&_h2]:text-sm [&_h2]:font-semibold [&_h2]:mt-2 [&_h3]:text-sm [&_h3]:font-semibold [&_strong]:font-semibold [&_code]:text-[11px] [&_code]:bg-slate-100 [&_code]:px-1 [&_code]:rounded [&_pre]:text-[11px] [&_pre]:bg-slate-50 [&_pre]:p-2 [&_pre]:rounded [&_pre]:overflow-x-auto [&_table]:w-full [&_table]:my-2 [&_table]:text-xs [&_th]:text-left [&_th]:font-medium [&_th]:text-slate-600 [&_th]:border-b [&_th]:border-slate-300 [&_th]:py-1 [&_td]:pr-3 [&_td]:py-0.5 [&_td]:align-top [&_td]:border-b [&_td]:border-slate-100 [&_blockquote]:border-l-2 [&_blockquote]:border-slate-300 [&_blockquote]:pl-2 [&_blockquote]:text-slate-500"
                  dangerouslySetInnerHTML={{ __html: marked.parse(selected.sourceText[name] ?? "") }}
                />
              </Section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
