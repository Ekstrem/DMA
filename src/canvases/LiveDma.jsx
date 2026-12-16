import { useEffect, useMemo, useState } from "react";
import { createLiveDmaReader } from "../lib/live-dma-reader";

export default function LiveDma({ apiOrigin, getAccessToken }) {
  const reader = useMemo(() => createLiveDmaReader({ apiOrigin, getAccessToken }), [apiOrigin, getAccessToken]);
  const [query, setQuery] = useState("");
  const [ref, setRef] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState(null);
  const [detail, setDetail] = useState(null);

  useEffect(() => {
    const request = new globalThis.AbortController();
    const context = { reader, query, attempt };
    const timer = setTimeout(() => reader.listBcc({ q: query.trim(), signal: request.signal }).then(
      (items) => { if (!request.signal.aborted) setList({ ...context, items }); },
      (error) => { if (!request.signal.aborted) setList({ ...context, error }); },
    ), query ? 250 : 0);
    return () => { clearTimeout(timer); request.abort(); };
  }, [reader, query, attempt]);

  useEffect(() => {
    if (!ref) return undefined;
    const request = new globalThis.AbortController();
    const context = { reader, ref, attempt };
    reader.getBcc(ref, { signal: request.signal }).then(
      (doc) => { if (!request.signal.aborted) setDetail({ ...context, doc }); },
      (error) => { if (!request.signal.aborted) setDetail({ ...context, error }); },
    );
    return () => request.abort();
  }, [reader, ref, attempt]);

  const result = list?.reader === reader && list.query === query && list.attempt === attempt ? list : null;
  const selected = detail?.reader === reader && detail.ref === ref && detail.attempt === attempt ? detail : null;
  return (
    <div className="min-h-screen font-sans" data-dma-mode="live">
      <header className="bg-slate-900 px-4 py-4 text-white"><div className="mx-auto max-w-7xl">DDD Discovery Canvas</div></header>
      <main className="mx-auto max-w-7xl space-y-4 p-4">
        <section className="space-y-3 rounded border border-slate-200 bg-white p-4">
          <h1 className="text-lg font-semibold">Реестр контекстов · live</h1>
          <div className="flex gap-2">
            <input aria-label="Поиск контекста" className="flex-1 rounded border p-2" value={query} onChange={(e) => { setRef(null); setQuery(e.target.value); }} />
            <button type="button" className="rounded border px-3" onClick={() => setAttempt((n) => n + 1)}>Обновить</button>
          </div>
          {!result && <p role="status">Читаем реестр…</p>}
          {result?.error && <p role="alert">{result.error.message}</p>}
          {result?.items?.length === 0 && <p role="status">{query.trim() ? "По запросу ничего не найдено" : "Реестр пуст"}</p>}
          {result?.items?.length > 0 && <ul className="divide-y">
            {result.items.map((item) => <li key={item.id} className="flex items-center justify-between gap-2 py-2">
              <span>{item.project || "Проект не указан"} · {item.name} · {item.status}</span>
              <button type="button" className="rounded border px-2 py-1" data-bcc-id={item.id} onClick={() => setRef({ id: item.id, designId: item.designId })}>Выбрать</button>
            </li>)}
          </ul>}
        </section>
        {ref && <section className="space-y-2 rounded border border-slate-200 bg-white p-4">
          <h2 className="font-semibold">1. BC Canvas</h2>
          {!selected && <p role="status">Читаем контекст…</p>}
          {selected?.error && <p role="alert">{selected.error.message}</p>}
          {selected?.doc && <>
            <p data-live-bcc={selected.doc.id}>{selected.doc.name} · {selected.doc.status} · {selected.doc.modelEdition} / {selected.doc.revision}</p>
            {selected.doc.purpose && <p>{selected.doc.purpose}</p>}
            <p>Связанные канвасы ещё не проверены.</p>
          </>}
        </section>}
      </main>
    </div>
  );
}
