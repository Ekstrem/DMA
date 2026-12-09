import { useState, useEffect } from "react";
import { Section } from "../components";
import { listCanvases } from "../lib/registry-api";

/**
 * Вкладка 0 — реестр ограниченных контекстов (выбор существующего или создание нового).
 *
 * Контракт read-side: Loop/docs/arch/design/bounded-context-canvas/4-query-api.md (rev 0.3):
 *   GET /api/v1/bounded-contexts?designId=&status=&q=&page=&pageSize= → CanvasListResponse
 *   { items: CanvasListItem[], total, page, pageSize }; total — полный после фильтров.
 * Карточка = designId + name + status (+ version/updatedAt). Выбор по designId, не по имени (§2.2).
 * Выбор не меняет состояние и не вызывает Start (§6.2–6.3).
 *
 * Источник данных — модуль registry-api.js: до готовности BCC Service/Gravitee — мок в форме
 * CanvasListResponse; при интеграции заменяется на реальный GET без изменения компонента.
 */

import { mockDocument } from "../lib/registry-api";

function statusBadge(status) {
  return (
    <span className={`px-2 py-0.5 rounded text-xs font-medium ${
      status === "Draft" ? "bg-amber-100 text-amber-700" :
      status === "Published" ? "bg-emerald-100 text-emerald-700" :
      "bg-slate-100 text-slate-600"
    }`}>{status}</span>
  );
}

export default function ContextRegistry({ designId, onSelectItem, onCreate }) {
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [state, setState] = useState({ status: "loading", data: null, error: null });

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 250);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading", data: null, error: null });
    listCanvases({ q: debouncedQ, page: 1, pageSize: 50 })
      .then((data) => !cancelled && setState({ status: "ready", data, error: null }))
      .catch((e) => !cancelled && setState({ status: "error", data: null, error: e }));
    return () => {
      cancelled = true;
    };
  }, [debouncedQ]);

  const items = state.data?.items ?? [];
  const total = state.data?.total ?? 0;

  return (
    <div className="grid grid-cols-3 gap-3">
      <Section title="0. Реестр контекстов" color="amber" span={3} hint="Выбрать существующий или создать новый дизайн">
        <div className="flex gap-2 mb-3">
          <input
            className="flex-1 border border-slate-300 rounded-md px-3 py-1.5 text-sm focus:ring-2 focus:ring-amber-400 focus:outline-none"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Поиск по имени (q)…"
          />
          <button
            onClick={onCreate}
            className="px-4 py-1.5 text-sm rounded-md bg-amber-500 hover:bg-amber-400 text-slate-900 font-medium transition-colors whitespace-nowrap"
          >
            + Создать новый
          </button>
        </div>

        {designId && (
          <div className="mb-3 text-xs text-slate-500 border border-slate-200 rounded-md px-3 py-2 bg-slate-50">
            Текущий дизайн: <span className="font-mono">{designId}</span>
          </div>
        )}

        <div className="border border-slate-200 rounded-lg overflow-hidden">
          {state.status === "loading" && (
            <div className="px-4 py-6 text-sm text-slate-400 text-center">Загрузка реестра…</div>
          )}
          {state.status === "error" && (
            <div className="px-4 py-3 text-sm text-red-600 text-center">
              Ошибка загрузки реестра{state.error?.status ? ` (HTTP ${state.error.status})` : ""}: {state.error?.message}
            </div>
          )}
          {state.status === "ready" && items.length === 0 && (
            <div className="px-4 py-3 text-sm text-slate-400 text-center">Нет сохранённых контекстов</div>
          )}
          {state.status === "ready" && items.length > 0 && (
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Имя</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Статус</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Версия</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Обновлён</th>
                  <th className="px-3 py-2 text-right text-xs font-medium text-slate-500"></th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.designId}
                    className={`border-t border-slate-100 hover:bg-slate-50 ${
                      item.designId === designId ? "bg-amber-50" : ""
                    }`}
                  >
                    <td className="px-3 py-2 font-medium">{item.name}</td>
                    <td className="px-3 py-2">{statusBadge(item.status)}</td>
                    <td className="px-3 py-2 text-slate-500">{item.version}</td>
                    <td className="px-3 py-2 text-slate-400 text-xs">{item.updatedAt}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        onClick={() => onSelectItem(item)}
                        className="px-2 py-1 text-xs rounded bg-indigo-100 hover:bg-indigo-200 text-indigo-700 font-medium"
                      >
                        Выбрать
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {state.status === "ready" && (
          <div className="mt-2 text-xs text-slate-400 text-right">Всего: {total}</div>
        )}
      </Section>
    </div>
  );
}
