import { useState } from "react";
import Modal from "./Modal";
import { mvCatalogOf, mvCatalogCount } from "../lib/mv-api";

/**
 * Панель «API» (вкладки 3/4/5). Уточнение владельца 2026-12-10: «Я хочу чтобы фронт смотрел на mv,
 * а архитектор туда выгрузил данные гравити».
 *
 * Поэтому ГЛАВНЫЙ источник — «MV (live)»: фронт читает MV-сервис (`by-design/{designId}`) и показывает
 * КАТАЛОГ ПРОЕКЦИЙ (документ → Views: viewKey/таблица/тип/колонки/правила). Данные Gravitee выгружает
 * в MV @AR; фронт их у шлюза не запрашивает.
 *
 * Два вспомогательных источника честно подписаны:
 *   «Gravitee live» — OpenAPI сохранённого документа через шлюз (`{id}/openapi`), проверка «что лежит на стенде»;
 *   «Документ»      — OpenAPI, собранный клиентом из формы (офлайн).
 *
 * Ничего не досоздаём: если @AR положит каталог Gateway как Views, он появится теми же полями.
 * Пусто → сообщение «в MV пока ничего нет», а не выдуманный список.
 */
export default function ApiContractPanel({
  openapi,
  loadLive = null,
  loadMv = null,
  liveBase = "",
  openapiPath = "/{id}/openapi",
  liveHint = "",
  docLabel = "документ",
  fileName = "openapi.json",
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [source, setSource] = useState(loadMv ? "mv" : "doc");
  const [live, setLive] = useState({ status: "idle", json: null, error: null });
  const [mv, setMv] = useState({ status: "idle", catalog: null, error: null });

  const docText = openapi ? JSON.stringify(openapi, null, 2) : "";
  const liveText = live.json ? JSON.stringify(live.json, null, 2) : "";
  const text = source === "live" ? liveText : docText;
  const current = source === "live" ? live.json : openapi;
  const paths = current ? Object.keys(current.paths ?? {}) : [];
  const schemas = current ? Object.keys(current.components?.schemas ?? {}) : [];

  const fetchLive = async () => {
    if (!loadLive) return;
    setLive({ status: "loading", json: null, error: null });
    try {
      const json = await loadLive();
      setLive({ status: "ok", json, error: null });
      setSource("live");
    } catch (e) {
      setLive({ status: "error", json: null, error: e?.message || String(e) });
      setSource("live");
    }
  };

  const fetchMv = async () => {
    if (!loadMv) return;
    setMv({ status: "loading", catalog: null, error: null });
    try {
      const docs = await loadMv();
      setMv({ status: "ok", catalog: mvCatalogOf(docs), error: null });
      setSource("mv");
    } catch (e) {
      setMv({ status: "error", catalog: null, error: e?.message || String(e) });
      setSource("mv");
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  const download = () => {
    const blob = new Blob([text], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  };

  const seg = (id, label, title) => (
    <button
      onClick={() => setSource(id)}
      title={title}
      className={`px-2.5 py-1 text-xs rounded ${source === id ? "bg-slate-900 text-white" : "bg-slate-200 text-slate-700 hover:bg-slate-300"}`}
    >
      {label}
    </button>
  );

  const catalog = mv.catalog ?? [];

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        disabled={disabled || (!docText && !loadMv)}
        title="Каталог проекций из MV (и спеки документа)"
        className="px-3 py-1.5 text-xs rounded-md font-medium bg-slate-200 hover:bg-slate-300 text-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
        data-api-panel
      >
        API
      </button>
      <Modal open={open} wide title={`API · ${docLabel}`} onClose={() => setOpen(false)} onSave={() => setOpen(false)} saveLabel="Закрыть">
        <div className="flex flex-wrap items-center gap-2">
          {seg("mv", "MV (live)", "Каталог проекций из MV-сервиса — данные Gravitee выгружает туда @AR")}
          {seg("live", "Gravitee live", "OpenAPI сохранённого документа через шлюз (проверка стенда)")}
          {seg("doc", "Документ", "OpenAPI, собранный клиентом из формы (офлайн)")}
          {loadMv && (
            <button onClick={fetchMv} disabled={mv.status === "loading"} className="px-2.5 py-1 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50">
              {mv.status === "loading" ? "Читаю MV…" : "Загрузить каталог из MV"}
            </button>
          )}
          {loadLive ? (
            <button onClick={fetchLive} disabled={live.status === "loading"} className="px-2.5 py-1 text-xs rounded bg-slate-700 hover:bg-slate-600 text-white disabled:opacity-50">
              {live.status === "loading" ? "Запрашиваю…" : "Загрузить спеку из Gravitee"}
            </button>
          ) : (
            liveHint && <span className="text-[11px] text-slate-500">{liveHint}</span>
          )}
          <span className="text-[11px] text-slate-400 font-mono">
            {source === "live" ? (liveBase || "") + openapiPath : "materialized-views/by-design/{designId}"}
          </span>
        </div>

        {source === "mv" && mv.status === "error" && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-2">
            MV-сервис не ответил: <span className="font-mono">{mv.error}</span>
          </div>
        )}

        {source === "mv" && (
          <div className="space-y-2">
            <div className="text-xs text-slate-500">
              документов: <span className="font-medium text-slate-700">{catalog.length}</span> · проекций:{" "}
              <span className="font-medium text-slate-700">{mvCatalogCount(catalog)}</span> · источник:{" "}
              <span className="font-mono">mv</span>
            </div>
            {catalog.length === 0 && (
              <div className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded p-2">
                В MV для этого дизайна пока ничего нет. Данные Gravitee выгружает в MV @AR — после выгрузки каталог
                появится здесь без изменений на фронте.
              </div>
            )}
            {catalog.map((d, i) => (
              <div key={d.id ?? i} className="border border-slate-200 rounded-lg p-2">
                <div className="text-xs text-slate-700 font-medium">
                  {d.contextName || "(без имени)"} · v{d.version ?? "—"} · {d.status || "—"}
                </div>
                <table className="w-full text-[11px] mt-1">
                  <thead>
                    <tr className="text-slate-500">
                      <th className="text-left font-medium">View</th>
                      <th className="text-left font-medium">Таблица</th>
                      <th className="text-left font-medium">Тип</th>
                      <th className="text-left font-medium">Колонок</th>
                      <th className="text-left font-medium">Правил</th>
                      <th className="text-left font-medium">Read model</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.views.map((v, j) => (
                      <tr key={v.viewKey || j} className="border-t border-slate-100">
                        <td className="font-mono">{v.viewKey || "—"}</td>
                        <td className="font-mono">{v.tableName || "—"}</td>
                        <td>{v.type || "—"}</td>
                        <td>{v.columns}</td>
                        <td>{v.projections}</td>
                        <td className="font-mono text-slate-500">{v.readModelClass || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}

        {source === "live" && live.status === "error" && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-2">
            Шлюз не отдал спеку: <span className="font-mono">{live.error}</span>
          </div>
        )}

        {source !== "mv" && (
          <>
            <div className="text-xs text-slate-500">
              путей: <span className="font-medium text-slate-700">{paths.length}</span> · схем:{" "}
              <span className="font-medium text-slate-700">{schemas.length}</span> · версия:{" "}
              <span className="font-mono">{current?.info?.version ?? "—"}</span> · источник:{" "}
              <span className="font-mono">{source === "live" ? "gravitee" : "документ"}</span>
            </div>
            {paths.length > 0 && (
              <ul className="font-mono text-[11px] space-y-0.5">
                {paths.map((p) => (
                  <li key={p}>{Object.keys(current.paths[p] ?? {}).join(", ").toUpperCase()} {p}</li>
                ))}
              </ul>
            )}
            <div className="flex gap-2">
              <button onClick={copy} disabled={!text} className="px-3 py-1 text-xs rounded bg-slate-200 hover:bg-slate-300 text-slate-800 disabled:opacity-40">
                {copied ? "✓ Скопировано" : "Копировать JSON"}
              </button>
              <button onClick={download} disabled={!text} className="px-3 py-1 text-xs rounded bg-slate-200 hover:bg-slate-300 text-slate-800 disabled:opacity-40">
                ↓ {fileName}
              </button>
            </div>
            <pre className="text-[11px] bg-slate-50 border border-slate-200 rounded p-2 max-h-[40vh] overflow-auto">{text || "—"}</pre>
          </>
        )}
      </Modal>
    </>
  );
}
