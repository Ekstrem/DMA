import { documentId } from "./live-dma-reader";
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

export function afterWrite(kind, slot, saved) {
  const id = documentId(kind, saved);
  const docs = slot.docs.filter((doc) => documentId(kind, doc) !== id);
  return slotFor(kind, [...docs, saved], id);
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
      let incomplete = false;
      const docs = await reader.related(kind, bcc, { signal, onIncomplete: () => { incomplete = true; } });
      if (!signal.aborted) update(kind, { ...slotFor(kind, docs), incomplete });
    } catch (error) {
      if (!signal.aborted) update(kind, { phase: "error", error });
    }
  }));
}
