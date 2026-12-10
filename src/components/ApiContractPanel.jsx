import { useState } from "react";
import Modal from "./Modal";

/**
 * Панель «API» документа (вопрос владельца 2026-12-10: «API — CommandAPI и query API из gravity»).
 *
 * Два источника, переключатель в окне:
 *  1. «Документ» — OpenAPI, который клиент собирает из ТОГО ЖЕ документа формы (работает всегда, в т.ч. без стенда);
 *  2. «Gravitee (live)» — OpenAPI, запрошенный ЧЕРЕЗ ШЛЮЗ (Gravitee) по пути `openapiPath` от края артефакта
 *     (`loadLive`). Это и есть «API из Gravity»: показывается то, что отдаёт стенд, а не то, что мы думаем.
 *
 * Честная граница: если шлюз не проксирует спеку (например маршрут `/openapi.json` не объявлен и Gravitee
 * трактует его как `{id}`), панель показывает ТЕКСТ ОШИБКИ и точный URL — это факт про инфраструктуру,
 * а не «пустой экран». Сверку «спека = рантайм» держит критерий openapi-guard в тестах.
 */
export default function ApiContractPanel({ openapi, loadLive = null, liveBase = "", openapiPath = "/{id}/openapi", liveHint = "", docLabel = "документ", fileName = "openapi.json", disabled = false }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [source, setSource] = useState("doc");
  const [live, setLive] = useState({ status: "idle", json: null, error: null });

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

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        disabled={disabled || !docText}
        title={docText ? "Показать OpenAPI документа" : "Документ пуст — API нечего показать"}
        className="px-3 py-1.5 text-xs rounded-md font-medium bg-slate-200 hover:bg-slate-300 text-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
      >
        API
      </button>
      <Modal
        open={open}
        wide
        title={`OpenAPI · ${docLabel}${current?.info?.title ? ` · ${current.info.title}` : ""}`}
        onClose={() => setOpen(false)}
        onSave={() => setOpen(false)}
        saveLabel="Закрыть"
      >
        <div className="flex flex-wrap items-center gap-2">
          {seg("doc", "Документ", "OpenAPI, собранный клиентом из формы (работает без стенда)")}
          {seg("live", "Gravitee (live)", "OpenAPI, запрошенный через шлюз (то, что отдаёт стенд)")}
          {loadLive ? (
            <button onClick={fetchLive} disabled={live.status === "loading"} className="px-2.5 py-1 text-xs rounded bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-50">
              {live.status === "loading" ? "Запрашиваю…" : "Загрузить из Gravitee"}
            </button>
          ) : (
            liveHint && <span className="text-[11px] text-slate-500">{liveHint}</span>
          )}
          <span className="text-[11px] text-slate-400 font-mono">{(liveBase || "") + openapiPath}</span>
        </div>

        {source === "live" && live.status === "error" && (
          <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded p-2">
            Шлюз не отдал спеку: <span className="font-mono">{live.error}</span>
            <div className="text-[11px] text-rose-600 mt-1">
              Это факт про маршрут Gravitee, а не про документ. Нужен маршрут, проксирующий спеку артефакта
              (например <span className="font-mono">/api/v1/&lt;artifact&gt;/openapi.json</span> → сервисный
              <span className="font-mono">/openapi.json</span>).
            </div>
          </div>
        )}

        {source === "live" && live.status === "ok" && (
          <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded p-2">
            Спека получена через Gravitee: путей {paths.length}, схем {schemas.length}.
          </div>
        )}

        <div className="text-xs text-slate-500">
          путей: <span className="font-medium text-slate-700">{paths.length}</span> · схем:{" "}
          <span className="font-medium text-slate-700">{schemas.length}</span> · версия:{" "}
          <span className="font-mono">{current?.info?.version ?? "—"}</span> · источник:{" "}
          <span className="font-mono">{source === "live" ? "gravitee" : "документ"}</span>
        </div>
        {paths.length > 0 && (
          <div className="text-xs">
            <div className="text-slate-500 mb-1">Пути</div>
            <ul className="font-mono text-[11px] space-y-0.5">
              {paths.map((p) => (
                <li key={p}>{Object.keys(current.paths[p] ?? {}).join(", ").toUpperCase()} {p}</li>
              ))}
            </ul>
          </div>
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
      </Modal>
    </>
  );
}
