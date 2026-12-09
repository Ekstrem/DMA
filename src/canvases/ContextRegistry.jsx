import { useState } from "react";
import { Section } from "../components";

/**
 * Вкладка 0 — реестр ограниченных контекстов (выбор существующего или создание нового).
 *
 * Контракт read-side: Loop/docs/arch/design/bounded-context-canvas/4-query-api.md (rev 0.3):
 * карточка реестра = designId + name + status (+ version/updatedAt), total — полный.
 * До появления BCC Service/Gravitee данные моковые в форме CanvasListItem;
 * при интеграции источник заменяется на GET /api/v1/bounded-contexts без изменения UI.
 *
 * Мок-документы: demo Chat (designId фиксирован) и пустой черновик.
 * Выбор по designId, не по имени (контракт §2.2); name — только отображение.
 */

import { demoBc } from "../lib/demo-data";

const DESIGN_ID_DEMO_CHAT = "7a1c9d0e-3b2f-4c8a-9e11-2f6a8b4c1d20"; // fixture design из 3-command-api.md §3
const DESIGN_ID_DEMO_SUPPORT = "3f4b1c2d-5e6f-4a7b-8c9d-0e1f2a3b4c5d"; // fixture design из 4-query-api.md §3

/** Мок-реестр в форме CanvasListItem (контракт 4-query-api §3). */
export function mockRegistry() {
  return [
    {
      id: DESIGN_ID_DEMO_CHAT,
      designId: DESIGN_ID_DEMO_CHAT,
      name: "Chat",
      classification: "Core",
      role: "Execution",
      status: "Draft",
      version: 4,
      updatedAt: "2026-12-08T18:04:06Z",
    },
    {
      id: DESIGN_ID_DEMO_SUPPORT,
      designId: DESIGN_ID_DEMO_SUPPORT,
      name: "Support",
      classification: "Supporting",
      role: "Execution",
      status: "Published",
      version: 2,
      updatedAt: "2026-12-07T10:00:00Z",
    },
  ];
}

/** Мок-документ по designId: demo Chat, остальные — пустой канвас с именем. */
export function mockDocument(item) {
  if (item.designId === DESIGN_ID_DEMO_CHAT) return demoBc();
  return undefined;
}

function statusBadge(status) {
  return (
    <span className={`px-2 py-0.5 rounded text-xs font-medium ${
      status === "Draft" ? "bg-amber-100 text-amber-700" :
      status === "Published" ? "bg-emerald-100 text-emerald-700" :
      "bg-slate-100 text-slate-600"
    }`}>{status || "Draft"}</span>
  );
}

export default function ContextRegistry({ designId, onSelectItem, onCreate, showToast }) {
  const [q, setQ] = useState("");
  const items = mockRegistry().filter(
    (i) => !q || i.name.toLowerCase().includes(q.toLowerCase())
  );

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
          {items.length === 0 ? (
            <div className="px-4 py-3 text-sm text-slate-400 text-center">Ничего не найдено</div>
          ) : (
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

        <div className="mt-3 text-xs text-slate-400">
          Мок-реестр до появления BCC Service через Gravitee; карточка = designId + name + status
          по контракту 4-query-api.md. Выбор не создаёт Canvas (контракт §6).
        </div>
      </Section>
    </div>
  );
}
