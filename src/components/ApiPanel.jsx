import { useState, useEffect } from "react";
import {
  checkConnection,
  getApiBaseUrl,
  setApiBaseUrl,
  saveCanvasToApi,
  listCanvases,
  loadCanvasFromApi,
} from "../lib/bc-api";

/* ── Small status indicator ───────────────────────────────────── */
function StatusDot({ status }) {
  const colors = {
    idle: "bg-slate-400",
    ok: "bg-emerald-500",
    error: "bg-red-500",
    loading: "bg-amber-400 animate-pulse",
  };
  return <span className={`inline-block w-2 h-2 rounded-full ${colors[status] || colors.idle}`} />;
}

/* ── Main API Panel ───────────────────────────────────────────── */
export default function ApiPanel({ bcData, onLoadBc, showToast }) {
  const [open, setOpen] = useState(false);
  const [baseUrl, setBaseUrlLocal] = useState(getApiBaseUrl);
  const [connStatus, setConnStatus] = useState("idle"); // idle | ok | error | loading
  const [saving, setSaving] = useState(false);
  const [canvasList, setCanvasList] = useState(null);
  const [listLoading, setListLoading] = useState(false);

  /* test connection */
  const testConnection = async () => {
    setConnStatus("loading");
    const r = await checkConnection();
    setConnStatus(r.ok ? "ok" : "error");
    if (r.ok) showToast("API подключен");
    else showToast(`Ошибка: ${r.error}`);
  };

  /* save base url */
  const applyUrl = () => {
    setApiBaseUrl(baseUrl);
    setConnStatus("idle");
    showToast("URL сохранён");
  };

  /* save to API */
  const handleSave = async () => {
    setSaving(true);
    try {
      const result = await saveCanvasToApi(bcData);
      showToast(`Сохранено! ID: ${result.id.slice(0, 8)}...`);
      setConnStatus("ok");
    } catch (e) {
      showToast(`Ошибка: ${e.message}`);
      setConnStatus("error");
    } finally {
      setSaving(false);
    }
  };

  /* load list */
  const handleLoadList = async () => {
    setListLoading(true);
    try {
      const result = await listCanvases({ pageSize: 50 });
      setCanvasList(result.items || []);
    } catch (e) {
      showToast(`Ошибка: ${e.message}`);
      setCanvasList(null);
    } finally {
      setListLoading(false);
    }
  };

  /* load specific canvas */
  const handleLoad = async (id) => {
    try {
      const state = await loadCanvasFromApi(id);
      onLoadBc(state);
      showToast(`Загружен: ${state.name}`);
      setOpen(false);
    } catch (e) {
      showToast(`Ошибка: ${e.message}`);
    }
  };

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="px-3 py-1.5 text-xs bg-emerald-600 hover:bg-emerald-500 rounded-md text-white font-medium transition-colors flex items-center gap-1.5"
      >
        <StatusDot status={connStatus} />
        API
      </button>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/40" onClick={() => setOpen(false)}>
      <div className="bg-white rounded-xl shadow-2xl w-[520px] max-h-[80vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="px-4 py-3 bg-emerald-600 text-white rounded-t-xl flex items-center justify-between">
          <span className="font-semibold text-sm">BoundedContextCanvas API</span>
          <button onClick={() => setOpen(false)} className="text-white/70 hover:text-white text-lg">&times;</button>
        </div>

        <div className="p-4 space-y-4">
          {/* Connection settings */}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Base URL</label>
            <div className="flex gap-2">
              <input
                className="flex-1 border border-slate-300 rounded-md px-3 py-1.5 text-sm focus:ring-2 focus:ring-emerald-400 focus:outline-none"
                value={baseUrl}
                onChange={(e) => setBaseUrlLocal(e.target.value)}
                placeholder="http://localhost:5000"
              />
              <button onClick={applyUrl}
                className="px-3 py-1.5 text-xs rounded bg-slate-200 hover:bg-slate-300 text-slate-700 font-medium">
                Сохранить
              </button>
              <button onClick={testConnection}
                className="px-3 py-1.5 text-xs rounded bg-emerald-100 hover:bg-emerald-200 text-emerald-800 font-medium flex items-center gap-1">
                <StatusDot status={connStatus} /> Тест
              </button>
            </div>
          </div>

          {/* Save */}
          <div className="flex gap-2">
            <button onClick={handleSave} disabled={saving}
              className="flex-1 px-4 py-2 text-sm rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:bg-indigo-300 text-white font-medium transition-colors">
              {saving ? "Сохранение..." : "Сохранить BC Canvas в API"}
            </button>
          </div>

          {/* Load */}
          <div>
            <button onClick={handleLoadList} disabled={listLoading}
              className="w-full px-4 py-2 text-sm rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 font-medium transition-colors">
              {listLoading ? "Загрузка списка..." : "Загрузить из API"}
            </button>

            {canvasList && (
              <div className="mt-2 border border-slate-200 rounded-lg overflow-hidden">
                {canvasList.length === 0 ? (
                  <div className="px-4 py-3 text-sm text-slate-400 text-center">Нет сохранённых канвасов</div>
                ) : (
                  <table className="w-full text-sm">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Имя</th>
                        <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Команда</th>
                        <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Статус</th>
                        <th className="px-3 py-2 text-right text-xs font-medium text-slate-500"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {canvasList.map((item) => (
                        <tr key={item.id} className="border-t border-slate-100 hover:bg-slate-50">
                          <td className="px-3 py-2 font-medium">{item.technicalName}</td>
                          <td className="px-3 py-2 text-slate-500">{item.ownerTeam}</td>
                          <td className="px-3 py-2">
                            <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                              item.status === "Draft" ? "bg-amber-100 text-amber-700" :
                              item.status === "Published" ? "bg-emerald-100 text-emerald-700" :
                              "bg-slate-100 text-slate-600"
                            }`}>{item.status || "Draft"}</span>
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button onClick={() => handleLoad(item.id)}
                              className="px-2 py-1 text-xs rounded bg-indigo-100 hover:bg-indigo-200 text-indigo-700 font-medium">
                              Загрузить
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}
          </div>

          {/* Info */}
          <div className="text-xs text-slate-400 border-t border-slate-100 pt-3">
            API отправляет данные BC Canvas в микросервис DigiTFactory.BoundedContextCanvas.
            Убедитесь, что сервис запущен локально.
          </div>
        </div>
      </div>
    </div>
  );
}
