import { Section, Input, DynTable } from "../components";
import { QUERY_FIELD_TYPES, QUERY_SORT_DIRECTIONS } from "../lib/query-api";

/**
 * FE-015: структура Response DTO и канонические endpoints потребителей (решение @AR 7366dec1).
 *
 * Зачем: Publish Query требует полноты (≥1 поле на DTO с `sourceColumn = <mvSource>.column` или computed,
 * list-DTO с `items` и пагинацией, канонические `consumers[].endpoints[]`), а свободный текст формы
 * этого не даёт. Структуру заполняет ЧЕЛОВЕК — здесь; исходный текст остаётся в `sourceFields`
 * и структуры не порождает (канон 6cca7d9e).
 *
 * Что блок НЕ делает: не разбирает текст автоматически (подсказка из 03-ddd — отдельным шагом,
 * только с подтверждением) и не подменяет незаполненные значения: сервисные правила зеркалит
 * `queryPublishBlockers` в панели команд.
 */
export default function QueryStructureSection({ dto, onChange }) {
  const fields = dto._fields ?? [];
  const patch = (p) => onChange({ ...dto, ...p });
  const pag = dto._pagination ?? { page: 1, pageSize: 20, total: 0, sort: "" };
  const setPag = (p) => patch({ _pagination: { ...pag, ...p } });
  // enum сервиса + ЛЮБОЕ уже записанное имя типа (ResponseFieldType::Named(String) допускает свои значения,
  // например «Guid»): иначе select показал бы «—» и сохранение молча потеряло бы тип (найдено живым прогоном)
  const usedTypes = [...new Set(fields.map((f) => String(f.type ?? "").trim()).filter(Boolean))];
  const typeOptions = [...QUERY_FIELD_TYPES, ...usedTypes.filter((t) => !QUERY_FIELD_TYPES.includes(t))];

  return (
    <div className="border-2 border-dashed border-violet-300 rounded-xl p-3 space-y-3">
      <div className="flex items-center gap-3 text-xs text-slate-600">
        <span className="font-medium">{dto.name || "(Response DTO без имени)"} — структура</span>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={dto._isList === true} onChange={(e) => patch({ _isList: e.target.checked })} />
          список (list)
        </label>
        {dto._isList && (
          <>
            <span>Pagination:</span>
            <Input value={String(pag.page ?? 1)} onChange={(v) => setPag({ page: Number(v) })} placeholder="page" className="w-14" />
            <Input value={String(pag.pageSize ?? 20)} onChange={(v) => setPag({ pageSize: Number(v) })} placeholder="pageSize" className="w-20" />
            <Input value={String(pag.total ?? 0)} onChange={(v) => setPag({ total: Number(v) })} placeholder="total" className="w-20" />
            <Input value={String(pag.sort ?? "")} onChange={(v) => setPag({ sort: v })} placeholder="table.column:asc" className="w-44" />
            <select
              value={(String(pag.sort ?? "").split(":")[1] ?? "").trim()}
              onChange={(e) => {
                const col = String(pag.sort ?? "").replace(/:[a-z]+$/, "").trim();
                setPag({ sort: e.target.value ? `${col}:${e.target.value}` : col });
              }}
              className="border border-slate-200 rounded px-1.5 py-1 text-xs bg-slate-50"
            >
              <option value="">—</option>
              {QUERY_SORT_DIRECTIONS.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </>
        )}
      </div>

      <DynTable
        columns={[
          { key: "name", label: "Поле", placeholder: "id" },
          { key: "type", label: "Тип", type: "select", options: typeOptions, width: "110px" },
          { key: "sourceColumn", label: "Источник MV", placeholder: "table.column" },
          { key: "computedExpression", label: "Или вычисление", placeholder: "sum(table.amount)" },
        ]}
        rows={fields}
        setRows={(rows) => patch({ _fields: rows })}
        addLabel="+ Поле DTO"
      />

      {fields.length === 0 && (
        <div className="text-xs text-slate-400">
          Структура не подтверждена: Draft можно сохранить, но Publish будет заблокирован (сервис требует ≥1 поле с источником MV).
        </div>
      )}
    </div>
  );
}

/** Канонические endpoints потребителя: список URI (сплит свободного текста запрещён каноном). */
export function ConsumerEndpoints({ consumer, onChange }) {
  const rows = consumer._endpoints ?? [];
  const set = (i, uri) => {
    const next = [...rows];
    next[i] = { ...next[i], uri };
    onChange({ ...consumer, _endpoints: next });
  };
  return (
    <div className="space-y-1">
      {rows.map((r, i) => (
        <div key={r._id ?? i} className="flex gap-1">
          <input
            value={r.uri ?? ""}
            onChange={(e) => set(i, e.target.value)}
            placeholder="/api/v1/ctx"
            className="flex-1 border border-slate-200 rounded px-2 py-1 text-xs bg-slate-50 focus:outline-none focus:ring-1 focus:ring-indigo-400 font-mono"
          />
          <button onClick={() => onChange({ ...consumer, _endpoints: rows.filter((_, idx) => idx !== i) })} className="text-rose-400 hover:text-rose-600 text-xs px-1">✕</button>
        </div>
      ))}
      <button onClick={() => onChange({ ...consumer, _endpoints: [...rows, { _id: `u-${rows.length}-${Date.now()}`, uri: "" }] })} className="text-xs text-indigo-600 hover:text-indigo-800 font-medium">
        + endpoint
      </button>
    </div>
  );
}

/** Секция «Потребители»: свободный текст (sourceFields) + канонические endpoints. */
export function ConsumersSection({ consumers, setConsumers }) {
  return (
    <Section title="Потребители → endpoints" color="orange" span={3} hint="Канонические URI объявленных GET-эндпоинтов (структуру подтверждает человек)">
      <div className="space-y-3">
        {(consumers ?? []).map((c, i) => (
          <div key={c._id ?? i} className="border border-slate-200 rounded-lg p-2 grid grid-cols-3 gap-2">
            <div className="space-y-1">
              <Input value={c.consumer} onChange={(v) => { const n = [...consumers]; n[i] = { ...c, consumer: v }; setConsumers(n); }} placeholder="Потребитель" />
              <Input value={c.purpose} onChange={(v) => { const n = [...consumers]; n[i] = { ...c, purpose: v }; setConsumers(n); }} placeholder="Назначение" />
            </div>
            <div className="col-span-2 space-y-1">
              <Input value={c.endpoints} onChange={(v) => { const n = [...consumers]; n[i] = { ...c, endpoints: v }; setConsumers(n); }} placeholder="Исходный текст эндпоинтов (→ sourceFields)" />
              <ConsumerEndpoints consumer={c} onChange={(next) => { const n = [...consumers]; n[i] = next; setConsumers(n); }} />
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}
