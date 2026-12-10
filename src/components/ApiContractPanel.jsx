import { useState } from "react";
import Modal from "./Modal";

/**
 * Панель «API» документа (ответ на вопрос владельца 2026-12-10: «будет ли API в интерфейсе
 * микросервисов/фронта. Сейчас не увидел»).
 *
 * Показывает OpenAPI, который клиент детерминированно собирает ИЗ ТОГО ЖЕ документа формы
 * (`commandApiOpenApi` / `queryApiOpenApi` / `materializedViewOpenApi`): пути, схемы DTO, статус документа.
 * То есть это не «вторая спека», а то же содержимое канваса в виде контракта — его можно скопировать
 * или скачать `.json` и отдать в сервис/в ревью.
 *
 * Чего панель НЕ делает: не ходит в сервис и не показывает его рантайм-спеку (её источник — стенд;
 * для проверки «спека = рантайм» есть отдельный критерий openapi-guard в тестах).
 */
export default function ApiContractPanel({ openapi, docLabel = "документ", fileName = "openapi.json", disabled = false }) {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = openapi ? JSON.stringify(openapi, null, 2) : "";
  const paths = openapi ? Object.keys(openapi.paths ?? {}) : [];
  const schemas = openapi ? Object.keys(openapi.components?.schemas ?? {}) : [];

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false); // нет доступа к буферу — ничего не обещаем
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

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        disabled={disabled || !text}
        title={text ? "Показать OpenAPI этого документа" : "Документ пуст — API нечего показать"}
        className="px-3 py-1.5 text-xs rounded-md font-medium bg-slate-200 hover:bg-slate-300 text-slate-800 disabled:opacity-40 disabled:cursor-not-allowed"
      >
        API
      </button>
      <Modal
        open={open}
        wide
        title={`OpenAPI · ${docLabel}${openapi?.info?.title ? ` · ${openapi.info.title}` : ""}`}
        onClose={() => setOpen(false)}
        onSave={() => setOpen(false)}
        saveLabel="Закрыть"
      >
        <div className="text-xs text-slate-500">
          путей: <span className="font-medium text-slate-700">{paths.length}</span> · схем:{" "}
          <span className="font-medium text-slate-700">{schemas.length}</span> · версия:{" "}
          <span className="font-mono">{openapi?.info?.version ?? "—"}</span> · статус:{" "}
          <span className="font-mono">{openapi?.["x-dtf-status"] ?? "—"}</span>
        </div>
        {paths.length > 0 && (
          <div className="text-xs">
            <div className="text-slate-500 mb-1">Пути</div>
            <ul className="font-mono text-[11px] space-y-0.5">
              {paths.map((p) => (
                <li key={p}>{Object.keys(openapi.paths[p] ?? {}).join(", ").toUpperCase()} {p}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex gap-2">
          <button onClick={copy} className="px-3 py-1 text-xs rounded bg-slate-200 hover:bg-slate-300 text-slate-800">
            {copied ? "✓ Скопировано" : "Копировать JSON"}
          </button>
          <button onClick={download} className="px-3 py-1 text-xs rounded bg-slate-200 hover:bg-slate-300 text-slate-800">
            ↓ {fileName}
          </button>
        </div>
        <pre className="text-[11px] bg-slate-50 border border-slate-200 rounded p-2 max-h-[45vh] overflow-auto">{text || "—"}</pre>
      </Modal>
    </>
  );
}
