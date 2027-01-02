import { documentId, LiveReadError, matchesContext } from "./live-dma-reader";
import { formFromDetail, newForm } from "./live-form-state";

export const KINDS = ["bcc", "adc", "cmd", "qry", "mv"];
export const TAB_LABELS = {
  bcc: "1. BC Canvas", adc: "2. Aggregate", cmd: "3. Command API", qry: "4. Query API", mv: "5. MV",
};

// A slot owns one editor and its validated choices. An ambiguous set never activates a document.
export function slotFor(kind, docs, selectedId) {
  if (!docs.length) return { phase: "absent", docs };
  if (!selectedId && docs.length > 1) return { phase: "choose", docs };
  const original = docs.find((doc) => !selectedId || documentId(kind, doc) === selectedId);
  if (!original) throw new Error("Выбранный документ не найден в ответе реестра.");
  return { phase: "ready", docs, original, form: formFromDetail(kind, original) };
}

export function newSlot(kind, bcc, docs = []) {
  return { phase: "ready", docs, original: null, form: newForm(kind, bcc) };
}

// A single detail GET (including read-back after a write) cannot prove that
// the rest of the list is complete. Keep the warning and the user's selection.
export function afterWrite(kind, slot, saved) {
  const id = documentId(kind, saved);
  const docs = [...slot.docs];
  const index = docs.findIndex((doc) => documentId(kind, doc) === id);
  if (index < 0) docs.push(saved);
  else docs[index] = saved;
  return { ...slotFor(kind, docs, id), incomplete: slot.incomplete };
}

// Reload just one tab. A selected document must never silently turn into
// a sibling, even if it is now missing, reassigned or no longer accessible.
export async function reloadSlot(reader, kind, slot, bcc, signal) {
  signal.throwIfAborted();
  if (!slot?.original) {
    let incomplete = false;
    const docs = await reader.related(kind, bcc, { signal, onIncomplete: () => { incomplete = true; } });
    signal.throwIfAborted();
    return { ...slotFor(kind, docs), incomplete };
  }
  const { original } = slot;
  const ref = {
    id: documentId(kind, original), designId: original.designId,
    project: original.sourceFields?.project ?? original.project ?? null,
    ...(original.apiVersion !== undefined && { apiVersion: original.apiVersion }),
  };
  const detail = await reader.exact(kind, ref, { signal });
  signal.throwIfAborted();
  if (kind !== "bcc" && bcc && !matchesContext(kind, detail, bcc)) {
    throw new LiveReadError("Документ больше не связан с выбранным контекстом.");
  }
  return afterWrite(kind, slot, detail);
}

// A failed child read must not turn its siblings into empty canvases or cancel their reads.
export async function readWorkspace(reader, ref, signal, update, readback) {
  const root = ref.kind ?? "bcc";
  let bcc;
  try {
    const detail = readback ?? await reader.exact(root, ref, { signal });
    if (signal.aborted) return;
    update(root, slotFor(root, [detail]));
    if (root !== "bcc") return;
    bcc = detail;
  } catch (error) {
    if (!signal.aborted) update(root, { phase: "error", error });
    return;
  }
  await Promise.all(KINDS.slice(1).map(async (kind) => {
    try {
      const slot = await reloadSlot(reader, kind, null, bcc, signal);
      if (!signal.aborted) update(kind, slot);
    } catch (error) {
      if (!signal.aborted) update(kind, { phase: "error", error });
    }
  }));
}
