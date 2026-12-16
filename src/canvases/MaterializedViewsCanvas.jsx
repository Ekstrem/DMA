import { Section, Input, DynTable, DynList } from "../components";
import { emptyView } from "../lib/schema";
import QueryContractSection from "./QueryContractSection";

const MV_TYPES = ["Основная", "Специализированная", "Append-only", "Агрегированная", "Убывающая"];
const MV_ACTIONS = ["INSERT", "UPDATE", "DELETE", "UPSERT"];

export default function MaterializedViewsCanvas({ data, setData }) {
  const set = (key) => (val) => setData({ ...data, [key]: val });

  const updateView = (vi, key, val) => {
    const next = [...data.views];
    next[vi] = { ...next[vi], [key]: val };
    set("views")(next);
  };

  const addView = () => set("views")([...data.views, emptyView()]);
  const removeView = (vi) => set("views")(data.views.filter((_, i) => i !== vi));

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="grid grid-cols-3 gap-3">
        <Section title="Контекст" color="amber">
          <Input data-live-field="contextName" value={data.contextName} onChange={set("contextName")} placeholder="Имя контекста" />
        </Section>
        <Section title="Обзор проекций" color="indigo" span={2} hint="Сводка всех Materialized Views">
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className="text-left pb-1 text-slate-500 font-medium">#</th>
                <th className="text-left pb-1 text-slate-500 font-medium">Таблица</th>
                <th className="text-left pb-1 text-slate-500 font-medium">Тип</th>
                <th className="text-left pb-1 text-slate-500 font-medium">Read Model</th>
              </tr>
            </thead>
            <tbody>
              {data.views.map((v, i) => (
                <tr key={v._id}>
                  <td className="text-slate-400">{i + 1}</td>
                  <td>{v.tableName || "—"}</td>
                  <td>{v.type || "—"}</td>
                  <td className="font-mono text-xs">{v.readModelClass || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      </div>

      {/* Per-view detail blocks */}
      {data.views.map((view, vi) => (
        <div
          key={view._id}
          className="border-2 border-dashed border-slate-300 rounded-xl p-3 space-y-3"
        >
          <div className="flex items-center justify-between">
            <span className="font-bold text-slate-700 text-sm">
              MV #{vi + 1}: {view.tableName || "(без имени)"}
            </span>
            {/* viewKey выводит сервис (slug из tableName) и возвращает — показывается read-only (вердикт @AR ecebf749) */}
            <span className="text-xs text-slate-400 font-mono" title="viewKey назначается сервисом после сохранения">
              key: {view._viewKey || "—"}
            </span>
            {data.views.length > 1 && (
              <button
                onClick={() => removeView(vi)}
                className="text-xs text-rose-500 hover:text-rose-700"
              >
                Удалить MV
              </button>
            )}
          </div>

          {/* Meta row */}
          <div className="grid grid-cols-4 gap-3">
            <Section title="Таблица" color="teal">
              <Input
                value={view.tableName}
                onChange={(v) => updateView(vi, "tableName", v)}
                placeholder="read_model.name"
              />
            </Section>
            <Section title="Тип" color="teal">
              <select
                value={view.type}
                onChange={(e) => updateView(vi, "type", e.target.value)}
                className="w-full border border-slate-200 rounded px-2 py-1.5 text-sm bg-slate-50
                  focus:outline-none focus:ring-1 focus:ring-indigo-400"
              >
                <option value="">—</option>
                {MV_TYPES.map((o) => (
                  <option key={o} value={o}>
                    {o}
                  </option>
                ))}
              </select>
            </Section>
            <Section title="Query API" color="teal">
              <Input
                value={view.queryApi}
                onChange={(v) => updateView(vi, "queryApi", v)}
                placeholder="GET /api/v1/..."
              />
            </Section>
            <Section title="Read Model Class" color="teal">
              <Input
                value={view.readModelClass}
                onChange={(v) => updateView(vi, "readModelClass", v)}
                placeholder="NameReadModel"
              />
            </Section>
          </div>

          {/* Columns + Projections */}
          <div className="grid grid-cols-2 gap-3">
            <Section title="Колонки" color="sky">
              <DynTable
                columns={[
                  { key: "column", label: "Колонка", placeholder: "id" },
                  { key: "dbType", label: "Тип", placeholder: "uuid" },
                  { key: "source", label: "Источник", placeholder: "Event.Field" },
                  { key: "queryDto", label: "DTO поле", placeholder: "field" },
                ]}
                rows={view.columns}
                setRows={(rows) => updateView(vi, "columns", rows)}
                addLabel="+ Колонка"
              />
            </Section>
            <div className="space-y-3">
              <Section title="Проекционные правила" color="emerald">
                <DynTable
                  columns={[
                    { key: "event", label: "Событие", placeholder: "EventName" },
                    { key: "action", label: "Действие", type: "select", options: MV_ACTIONS },
                    { key: "affected", label: "Колонки", placeholder: "col1, col2" },
                  ]}
                  rows={view.projections}
                  setRows={(rows) => updateView(vi, "projections", rows)}
                />
              </Section>
              <Section title="Индексы" color="slate">
                <DynList
                  items={view.indexes}
                  setItems={(items) => updateView(vi, "indexes", items)}
                  placeholder="PK / IX_..."
                />
              </Section>
            </div>
          </div>

          {/* Query contract + структурированные индексы (FE-010): Publish MV требует их заполненными;
              исходные indexes[]/sourceFields выше не затрагиваются */}
          <QueryContractSection view={view} onChange={(nextView) => set("views")(data.views.map((v, i) => (i === vi ? nextView : v)))} />
        </div>
      ))}

      <button
        onClick={addView}
        className="w-full border-2 border-dashed border-indigo-300 rounded-xl py-3
          text-indigo-600 hover:bg-indigo-50 text-sm font-medium transition-colors"
      >
        + Добавить Materialized View
      </button>
    </div>
  );
}
