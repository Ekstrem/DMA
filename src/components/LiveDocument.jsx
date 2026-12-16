import { useState } from "react";
import LiveForm from "./LiveForm";
import ApiContractPanel from "./ApiContractPanel";
import { documentId } from "../lib/live-dma-reader";
import { TAB_LABELS } from "../lib/live-workspace";
import { commandApiOpenApi, cmdStateToDocument } from "../lib/cmd-api";
import { queryApiOpenApi, queryStateToDocument } from "../lib/query-api";
import { materializedViewOpenApi, mvStateToDocument } from "../lib/mv-api";

const specs = {
  cmd: (form) => commandApiOpenApi(cmdStateToDocument(form)),
  qry: (form) => queryApiOpenApi(queryStateToDocument(form)),
  mv: (form) => materializedViewOpenApi(mvStateToDocument(form)),
};

function DocActions({ slot, busy, onCommand }) {
  const [reason, setReason] = useState("");
  const status = slot.original?.status;
  const button = (action, label, disabled = false, secondary = false) => (
    <button className={secondary ? "dma-button" : "dma-primary"} data-action={action}
      disabled={disabled || busy || slot.locked} onClick={() => onCommand(action, reason.trim())}>{label}</button>
  );
  return <div className="flex flex-wrap items-center gap-2">
    {!slot.original && button("start", "Создать на сервере")}
    {status === "Draft" && <>
      {button("save", "Сохранить черновик", !slot.dirty)}
      {button("publish", "Опубликовать", slot.dirty, true)}
      {slot.dirty && <span className="text-xs text-amber-800">Перед публикацией сохраните изменения</span>}
    </>}
    {status === "Published" && button("revise", "Вернуть в черновик")}
    {(status === "Draft" || status === "Published") && <details className="ml-auto text-sm">
      <summary className="cursor-pointer text-slate-600">Снять с использования</summary>
      <div className="mt-2 flex flex-wrap gap-2">
        <input aria-label="Причина устаревания" className="dma-field" placeholder="Причина устаревания" value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy || slot.locked} />
        {button("deprecate", "Пометить устаревшим", !reason.trim() || slot.dirty, true)}
      </div>
    </details>}
  </div>;
}

function refLabel(kind, doc) {
  return [doc.aggregateKey || doc.name || doc.contextName, doc.apiVersion, doc.status, documentId(kind, doc)].filter(Boolean).join(" · ");
}

export default function LiveDocument({ kind, slot, slots, canWrite, operation, reader, onSelect, onNew, onCommand, onChange, onRetry, showToast }) {
  const busy = Boolean(operation);
  if (!slot || (operation === "read" && !slot.form)) return <p className="dma-card p-5" role="status">Читаем документ…</p>;
  if (slot.phase === "error") return <div className="dma-error" role="alert">
    {slot.error.message} <button className="underline" disabled={busy} onClick={onRetry}>Повторить чтение</button>
  </div>;
  const { docs, original, form } = slot;
  const id = original && documentId(kind, original);
  const editable = canWrite && !slot.locked && !busy && (!original || original.status === "Draft");
  const canAdd = canWrite && !slot.locked && !slot.incomplete && ["adc", "mv"].includes(kind) && slots.bcc?.original?.status !== "Deprecated" &&
    (slot.phase === "absent" || (kind === "adc" && original));
  const mv = slots.mv;
  return <>
    <section className="dma-card mb-4 space-y-3 p-4" data-live-document={id || undefined} data-revision={original?.revision}
      data-api-version={original?.apiVersion} data-design-id={original?.designId} data-state={slot.phase} aria-busy={busy}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold">{TAB_LABELS[kind]}</h2>
        {slot.phase === "choose" && <p className="text-sm text-amber-800">Несколько документов. Выберите точную версию.</p>}
        {(docs.length > 1 || (docs.length && !original)) ? <select className="dma-field max-w-full" aria-label="Выбрать документ"
          disabled={busy || slot.locked} value={id || ""} onChange={(e) => onSelect(e.target.value)}>
          <option value="" disabled>Выберите документ</option>
          {docs.map((doc) => <option key={documentId(kind, doc)} value={documentId(kind, doc)}>{refLabel(kind, doc)}</option>)}
        </select> : null}
        {original && <>
          <span className={original.status === "Published" ? "dma-published" : "dma-badge"}>{original.status}</span>
          <span className="text-xs text-slate-600">{original.apiVersion && `API ${original.apiVersion} · `}{original.modelEdition} · rev {original.revision}</span>
          <span className="break-all font-mono text-xs text-slate-500">{id}</span>
        </>}
        {canAdd && <button className="dma-button ml-auto" disabled={busy} onClick={onNew}>+ Создать документ</button>}
        {specs[kind] && form && !form._readOnlyReason && <ApiContractPanel key={id || "new"} docLabel={TAB_LABELS[kind]} fileName={`${kind}.openapi.json`}
          openapi={specs[kind](form)} loadLive={id ? () => reader.openapi(kind, id) : null}
          loadMv={mv?.original ? async () => [mv.original] : null} openapiPath={`/${id}/openapi`} />}
      </div>
      {slot.incomplete && <p role="status" className="text-sm text-amber-800">Показаны только подтверждённые документы. Для части записей связь с контекстом не определена.</p>}
      {slot.phase === "absent" && <p role="status" className="text-sm text-slate-600">В реестре нет связанного документа для этого контекста.</p>}
      {form && (!canWrite || form._readOnlyReason || original?.status === "Deprecated" ? <span className="dma-badge">Только чтение</span> :
        <DocActions key={id || "new"} slot={slot} busy={busy} onCommand={onCommand} />)}
      {busy && <p role="status">{operation === "read" ? "Обновляем документ…" : "Проверяем результат команды…"}</p>}
      {!busy && slot.problem && <p className="dma-error" role="alert">{slot.problem}{slot.locked && <> <button className="underline" onClick={onRetry}>Перечитать данные</button></>}</p>}
    </section>
    {form && <LiveForm kind={kind} state={form} setState={onChange} readOnly={!editable} bcc={slots.bcc?.original} showToast={showToast} />}
  </>;
}
