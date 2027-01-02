import { useEffect, useRef, useState } from "react";
import { readRelease } from "../lib/live-release";
import { KINDS, slotFor } from "../lib/live-workspace";
import LiveWorkspace from "./LiveWorkspace";

// Only the explicitly configured test portal exposes this path. A release supplies
// identities, never a transport, credentials, document bodies or write access.
export default function LiveRelease({ reader, onBack }) {
  const [text, setText] = useState("");
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const pending = useRef(null);
  useEffect(() => () => pending.current?.abort(), []);
  const verify = async () => {
    if (pending.current) return;
    const controller = new globalThis.AbortController();
    pending.current = controller;
    setBusy(true);
    setProblem("");
    setResult(null);
    try {
      const { releaseId, docs } = await readRelease(reader, text, {
        environment: import.meta.env.VITE_DMA_ENVIRONMENT, signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      const slots = Object.fromEntries(KINDS.map((kind) => [kind, slotFor(kind, docs[kind])]));
      setResult({ releaseId, slots });
    } catch (error) {
      if (!controller.signal.aborted) setProblem(error.message);
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };
  if (result) return <>
    <div className="dma-card mb-4 break-all p-4 text-sm" data-release-id={result.releaseId}>
      Проверенный комплект · только чтение · {result.releaseId}
    </div>
    <LiveWorkspace selection={{ kind: "bcc" }} reader={reader} canWrite={false} verifiedSlots={result.slots}
      onBack={onBack} onRefresh={verify} />
  </>;
  return <section className="dma-card space-y-4 p-5">
    <button className="dma-button" onClick={() => onBack()}>← К реестру</button>
    <h1 className="text-lg font-semibold">Закреплённый комплект · только чтение</h1>
    <p className="text-sm">Вставьте JSON с releaseId и release из доверенного источника. До 128 КиБ. Проверим состав и загрузим опубликованные документы из тестового реестра.</p>
    <textarea className="dma-field w-full font-mono text-xs" aria-label="JSON комплекта" rows={8} spellCheck={false}
      autoComplete="off" value={text} disabled={busy} onChange={(e) => setText(e.target.value)} />
    {problem && <p role="alert" className="dma-error">{problem}</p>}
    <button className="dma-primary" disabled={busy || !text.trim()} onClick={verify}>{busy ? "Проверяем комплект…" : "Проверить и открыть"}</button>
  </section>;
}
