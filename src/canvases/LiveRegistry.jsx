import { useEffect, useState } from "react";
import { groupByProject, formatGroupCount } from "../lib/registry-flow";
import { documentId } from "../lib/live-dma-reader";

const sections = { bcc: "Контексты", cmd: "Command API", qry: "Query API" };

async function listItems(reader, section, query, signal) {
  if (section === "bcc") return reader.listBcc({ q: query.trim(), signal });
  const items = await reader.listApis(section, { signal });
  const text = query.trim().toLowerCase();
  return items.map((item) => ({
    ...item, id: documentId(section, item), kind: section, name: item.contextName,
  })).filter((item) => [item.name, item.id, item.designId, item.apiVersion].some((value) => value?.toLowerCase().includes(text)));
}

function ContextRow({ item, onOpen }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm">
      <div className="min-w-0 flex-1 basis-48">
        <p className="break-words font-medium text-slate-900">{item.name}</p>
        <p className="mt-0.5 break-all text-xs text-slate-500">{item.kind ? `API ${item.apiVersion} · ${item.id}` : [item.classification, item.subdomain].filter(Boolean).join(" · ")}</p>
      </div>
      <span className="text-xs tabular-nums text-slate-500">
        {item.modelEdition && `${item.modelEdition} · `}{item.revision != null && `rev ${item.revision}`}
        {item.updatedAt && ` · ${String(item.updatedAt).slice(0, 10)}`}
      </span>
      <span className={item.status === "Published" ? "dma-published" : "dma-badge"}>{item.status}</span>
      <button className="dma-button" data-bcc-id={item.kind ? undefined : item.id} data-api-id={item.kind ? item.id : undefined} onClick={() => onOpen(item)}>Выбрать</button>
    </li>
  );
}

function ContextGroups({ items, searching, onOpen }) {
  const [expanded, setExpanded] = useState(null);
  return groupByProject(items).map((group) => (
    <div key={group.key} className="border-t border-slate-200">
      {group.subgroups && <h3 className="px-4 pt-3 text-sm font-bold text-slate-600" data-registry-project={group.title}>{group.title} · {group.count}</h3>}
      {(group.subgroups ?? [group]).map((part) => {
        const key = JSON.stringify([group.key, part.key]);
        const open = expanded === key || (expanded === null && searching);
        return <div key={key}>
          <button className={`flex w-full items-center gap-2 py-3 pr-4 text-left text-sm hover:bg-indigo-50 ${group.subgroups ? "pl-8" : "pl-4"}`}
            data-registry-project={group.subgroups ? undefined : group.title} data-registry-subgroup={group.subgroups ? part.title : undefined}
            aria-expanded={open} onClick={() => setExpanded(open ? "" : key)}>
            <span aria-hidden="true" className="text-slate-400">{open ? "▾" : "▸"}</span>
            <span className="font-semibold">{part.title}</span>
            <span className="dma-badge" data-group-count={part.title}>{formatGroupCount(part.count, part.active, part.fixtures)}</span>
          </button>
          {open && <ul className="divide-y divide-slate-100 bg-slate-50/60">
            {part.items.map((item) => <ContextRow key={item.id} item={item} onOpen={onOpen} />)}
          </ul>}
        </div>;
      })}
    </div>
  ));
}

export default function LiveRegistry({ reader, section, setSection, query, setQuery, canWrite, onOpen, onCreate, onRefresh, onRelease, generation }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    const request = new globalThis.AbortController();
    const context = { reader, query, generation, section };
    const timer = setTimeout(() => listItems(reader, section, query, request.signal).then(
      (items) => {
        if (!request.signal.aborted) setList({ ...context, items, time: new Date().toISOString().slice(11, 19) });
      },
      (error) => { if (!request.signal.aborted) setList({ ...context, error }); },
    ), query ? 250 : 0);
    return () => { clearTimeout(timer); request.abort(); };
  }, [reader, query, generation, section]);
  const current = list?.reader === reader && list.section === section && list.query === query && list.generation === generation ? list : null;
  const active = current?.items?.filter((item) => item.status !== "Deprecated") ?? [];
  const history = current?.items?.filter((item) => item.status === "Deprecated") ?? [];
  return (
    <section className="dma-card" aria-label="Реестр контекстов">
      <div className="space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-semibold">Реестр контекстов</h1>
          {current?.items && <span className="text-xs text-slate-500" data-registry-mode="live">Активных: {active.length} · всего: {current.items.length} · загружено {current.time} UTC</span>}
        </div>
        <nav className="flex flex-wrap gap-2" aria-label="Разделы реестра">
          {Object.entries(sections).map(([id, label]) => <button key={id} data-section={id} className={id === section ? "dma-primary" : "dma-button"}
            aria-pressed={id === section} onClick={() => { setSection(id); setQuery(""); }}>{label}</button>)}
        </nav>
        {section !== "bcc" && <p className="text-sm text-slate-600">Самостоятельные документы {sections[section]}. Выбор версии не связывает её с контекстом.</p>}
        <div className="flex flex-wrap gap-2">
          <input type="text" aria-label={section === "bcc" ? "Поиск контекста" : "Поиск API"} placeholder={section === "bcc" ? "Поиск по имени контекста" : "Имя, идентификатор или версия API"} className="dma-field min-w-0 flex-1 basis-56"
            value={query} onChange={(e) => setQuery(e.target.value)} />
          <button className="dma-button" onClick={onRefresh}>Обновить</button>
          {import.meta.env.VITE_DMA_ENVIRONMENT === "dtf-test" && onRelease &&
            <button className="dma-button" onClick={onRelease}>Открыть закреплённый комплект</button>}
          {canWrite && current?.items && <button className="dma-primary" onClick={onCreate}>+ Создать {section === "bcc" ? "контекст" : sections[section]}</button>}
        </div>
        {!current && <p role="status">Читаем реестр…</p>}
        {current?.error && <p role="alert" className="dma-error">{current.error.message} Используйте «Обновить», чтобы повторить чтение.</p>}
        {current?.items?.length === 0 && <p role="status">{query.trim() ? "По запросу ничего не найдено" : "Реестр пуст"}</p>}
      </div>
      <ContextGroups key={`${section}:${query}`} items={active} searching={!!query.trim()} onOpen={onOpen} />
      {!!history.length && <details className="border-t border-slate-200">
        <summary className="cursor-pointer p-4 text-sm text-slate-500">Устаревшие документы ({history.length})</summary>
        <ul>{history.map((item) => <ContextRow key={item.id} item={item} onOpen={onOpen} />)}</ul>
      </details>}
    </section>
  );
}
