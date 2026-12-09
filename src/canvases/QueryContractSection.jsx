import { Section, DynTable, Input } from "../components";
import { FILTER_OPERATORS, SORT_DIRECTIONS, INDEX_KINDS, emptyQueryContract } from "../lib/mv-api";

/**
 * Секция «Query contract» и «Структурированные индексы» одной View (FE-010).
 *
 * Контракт: docs/arch/schemas/materialized-views.schema.json — queryContractDefinition, filterDefinition,
 * sortDefinition, paginationDefinition, indexDefinition. Enums без fallback: в select нет подстановки —
 * неизвестное значение остаётся пустым/как есть, сервер отвечает 400.
 * Форма пишет в строку View: _queryContract, _indexDefinitions (их читает viewToDefinition);
 * исходные indexes[]/sourceFields не затрагиваются. Publish MV требует их заполненными (test-acceptance §3.5).
 */


const strip = (rows) => (rows || []).map(({ _id, ...r }) => r);

export default function QueryContractSection({ view, onChange }) {
  const qc = view._queryContract ?? emptyQueryContract();
  const setQc = (patch) => onChange({ ...view, _queryContract: { ...qc, ...patch } });
  const idxRows = (view._indexDefinitions ?? []).map((d, i) => ({ _id: `idx-${i}`, ...d, columnsText: (d.columns || []).join(", ") }));
  const setIdx = (rows) =>
    onChange({
      ...view,
      _indexDefinitions: strip(rows).map(({ columnsText, predicate, ...d }) => ({
        ...d,
        columns: String(columnsText ?? "").split(",").map((c) => c.trim()).filter(Boolean),
        ...(predicate?.trim() ? { predicate: predicate.trim() } : {}),
      })),
    });
  const columns = (view.columns || []).map((c) => c.column).filter(Boolean);

  return (
    <div className="grid grid-cols-2 gap-3">
      <Section title="Query contract (scope Query API)" color="violet" hint="Без объявленного scope достаточность индексов недоказуема — Publish требует заполнения">
        <DynTable
          columns={[
            { key: "field", label: "Поле API", placeholder: "userId" },
            { key: "column", label: "Колонка MV", placeholder: "user_id", type: "select", options: columns },
            { key: "operator", label: "Оператор", type: "select", options: FILTER_OPERATORS },
          ]}
          rows={qc.filters.map((r, i) => ({ _id: `f-${i}`, ...r }))}
          setRows={(rows) => setQc({ filters: strip(rows) })}
          addLabel="+ Фильтр"
        />
        <div className="mt-2">
          <DynTable
            columns={[
              { key: "field", label: "Поле API", placeholder: "createdAt" },
              { key: "column", label: "Колонка MV", placeholder: "created_at", type: "select", options: columns },
              { key: "direction", label: "Направление", type: "select", options: SORT_DIRECTIONS },
            ]}
            rows={qc.sort.map((r, i) => ({ _id: `s-${i}`, ...r }))}
            setRows={(rows) => setQc({ sort: strip(rows) })}
            addLabel="+ Сортировка"
          />
        </div>
        <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
          <span>Pagination:</span>
          <Input value={String(qc.pagination?.defaultPageSize ?? "")} onChange={(v) => setQc({ pagination: { ...qc.pagination, defaultPageSize: Number(v) } })} placeholder="20" className="w-16" />
          <span>по умолчанию /</span>
          <Input value={String(qc.pagination?.maxPageSize ?? "")} onChange={(v) => setQc({ pagination: { ...qc.pagination, maxPageSize: Number(v) } })} placeholder="100" className="w-16" />
          <span>максимум (≤ 100)</span>
        </div>
      </Section>

      <Section title="Структурированные индексы" color="rose" hint="Каждый filter/sort должен быть покрыт индексом; Publish требует PrimaryKey или Unique">
        <DynTable
          columns={[
            { key: "name", label: "Имя", placeholder: "IX_table_col" },
            { key: "kind", label: "Вид", type: "select", options: INDEX_KINDS },
            { key: "columnsText", label: "Колонки (через ,)", placeholder: "user_id, created_at" },
            { key: "predicate", label: "Predicate", placeholder: "(необязательно)" },
          ]}
          rows={idxRows}
          setRows={setIdx}
          addLabel="+ Индекс"
        />
      </Section>
    </div>
  );
}
