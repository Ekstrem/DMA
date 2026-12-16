import { useEffect, useRef, useState } from "react";
import { KINDS, TAB_LABELS, afterWrite, newSlot, readWorkspace, slotFor } from "../lib/live-workspace";
import { documentId } from "../lib/live-dma-reader";
import { formBlockers } from "../lib/live-form-state";
import { bcToMd, aggToMd, cmdToMd, queryToMd, mvToMd } from "../lib/markdown";
import { downloadMd } from "../lib/download";
import LiveDocument from "../components/LiveDocument";

const exportsByKind = {
  bcc: [bcToMd, "1-bounded-context-canvas.md"], adc: [aggToMd, "2-aggregate-design-canvas.md"],
  cmd: [cmdToMd, "3-command-api.md"], qry: [queryToMd, "4-query-api.md"], mv: [mvToMd, "5-materialized-views.md"],
};
const messages = { start: "Документ создан", save: "Черновик сохранён", publish: "Опубликовано", revise: "Документ возвращён в черновик", deprecate: "Документ помечен устаревшим" };
const phaseLabels = { error: "Ошибка", absent: "Нет документа", choose: "Выбор версии" };
const discard = () => window.confirm("Несохранённые изменения будут потеряны. Продолжить?");

export default function LiveWorkspace({ selection, reader, writer, canWrite, onBack, onRefresh, onBusy, showToast, readback, verifiedSlots }) {
  const root = selection.kind ?? "bcc";
  const [slots, setSlots] = useState(() => verifiedSlots ?? (selection.create ? { [root]: newSlot(root, null) } : {}));
  const [kind, setKind] = useState(root);
  const [busy, setBusy] = useState(false);
  const pending = useRef(null);
  const current = slots[kind];
  const bcc = slots.bcc?.original ?? null;
  const dirty = Object.values(slots).some((slot) => slot.dirty);

  useEffect(() => {
    const controller = new globalThis.AbortController();
    if (!selection.create && !verifiedSlots) {
      readWorkspace(reader, selection, controller.signal, (key, slot) => {
        setSlots((prev) => ({ ...prev, [key]: slot }));
      }, readback);
    }
    return () => { controller.abort(); pending.current?.abort(); };
  }, [selection, reader, readback, verifiedSlots]);

  useEffect(() => {
    if (!dirty && !busy) return undefined;
    const beforeUnload = (e) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, busy]);

  const replace = (slot) => setSlots((prev) => ({ ...prev, [kind]: slot }));
  const change = (value) => {
    if (!canWrite || pending.current || current.locked || (current.original && current.original.status !== "Draft")) return;
    setSlots((prev) => {
      const slot = prev[kind];
      const form = typeof value === "function" ? value(slot.form) : value;
      return { ...prev, [kind]: { ...slot, form, dirty: true, problem: null } };
    });
  };
  const refresh = () => {
    if (!busy && (!dirty || discard())) {
      if (selection.create) onBack();
      else onRefresh(selection);
    }
  };
  const send = async (action, reason) => {
    if (!canWrite || pending.current || current.locked) return;
    const blockers = formBlockers(kind, current.form, action);
    if (kind === "bcc" && KINDS.slice(1).some((k) => slots[k]?.dirty)) {
      blockers.push("Сначала сохраните изменения на других вкладках.");
    }
    if (blockers.length) { replace({ ...current, problem: blockers.join(" · ") }); return; }
    const controller = new globalThis.AbortController();
    pending.current = controller;
    setBusy(true);
    onBusy(true);
    try {
      const saved = await writer.execute({ kind, action, state: current.form, original: current.original, bcc, reason, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (kind === root) {
        // The project's identity may have changed. Invalidate all children before displaying it again.
        onRefresh({ kind, id: documentId(kind, saved), designId: saved.designId, apiVersion: saved.apiVersion,
          project: saved.sourceFields?.project ?? saved.project }, saved);
      } else {
        replace(afterWrite(kind, current, saved));
      }
      showToast(`${messages[action]} · ${saved.modelEdition} · rev ${saved.revision}`);
    } catch (error) {
      if (!controller.signal.aborted) replace({ ...current,
        locked: error.unknownOutcome || [401, 403, 409, 412].includes(error.status),
        problem: error.unknownOutcome ? "Результат операции не подтверждён. Не повторяйте запись, сначала проверьте реестр." : error.message,
      });
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) { setBusy(false); onBusy(false); }
    }
  };
  const download = (key) => {
    const [convert, filename] = exportsByKind[key];
    downloadMd(filename, convert(slots[key].form));
  };
  return <>
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <button className="dma-button" disabled={busy} onClick={() => { if (!dirty || discard()) onBack(); }}>← К реестру</button>
      <h1 className="min-w-0 flex-1 basis-52 break-words text-base font-semibold">
        {root !== "bcc" ? `Самостоятельный документ · ${TAB_LABELS[root].slice(3)}` : selection.create ? "Новый контекст" : [bcc?.sourceFields?.project ?? bcc?.project, bcc?.name ?? selection.name].filter(Boolean).join(" / ")}
      </h1>
      {!selection.create && <button className="dma-button" disabled={busy} onClick={refresh}>Обновить</button>}
      {current?.form && !current.form._readOnlyReason && <button className="dma-button" onClick={() => download(kind)}>Скачать .md</button>}
      {KINDS.every((key) => slots[key]?.original && !slots[key].form._readOnlyReason) && <button className="dma-button" onClick={() => KINDS.forEach(download)}>Все 5</button>}
    </div>
    <nav aria-label="Канвасы" className="mb-4 flex gap-1 overflow-x-auto rounded-lg bg-slate-900 p-1">
      {(root === "bcc" ? KINDS : [root]).map((key) => {
        const slot = slots[key];
        const label = slot?.dirty ? "Изменён" : phaseLabels[slot?.phase] || slot?.original?.status || (slot?.form ? "Новый" : bcc ? "Загрузка…" : "");
        return <button key={key} data-live-tab={key} disabled={busy || (key !== root && !bcc)} aria-current={key === kind ? "page" : undefined}
          className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 text-left text-sm font-medium disabled:opacity-50 ${kind === key ? "bg-white text-slate-900" : "text-white hover:bg-slate-700"}`}
          onClick={() => setKind(key)}>
          {TAB_LABELS[key]}<span className={`block text-xs ${slot?.phase === "error" ? "text-rose-500" : "opacity-70"}`}>{label}</span>
        </button>;
      })}
    </nav>
    <LiveDocument key={kind} kind={kind} slot={current} slots={slots} busy={busy} canWrite={canWrite} reader={reader}
      onCommand={send} onChange={change} onRetry={refresh} showToast={showToast}
      onSelect={(id) => { if (!current.dirty || discard()) replace({ ...slotFor(kind, current.docs, id), incomplete: current.incomplete }); }}
      onNew={() => { if (!current.dirty || discard()) replace(newSlot(kind, bcc, current.docs)); }} />
    {root === "bcc" && ["cmd", "qry"].includes(kind) && ["absent", "error"].includes(current?.phase) &&
      <button className="dma-button mt-3" disabled={busy} onClick={() => { if (!dirty || discard()) onBack(kind); }}>
        Открыть реестр {TAB_LABELS[kind].slice(3)}
      </button>}
  </>;
}
