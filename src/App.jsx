import { useState, useEffect, useMemo } from "react";
import {
  BoundedContextCanvas,
  AggregateCanvas,
  CommandApiCanvas,
  MaterializedViewsCanvas,
  QueryApiCanvas,
} from "./canvases";
import ContextRegistry from "./canvases/ContextRegistry";
import AggregateSnapshot from "./canvases/AggregateSnapshot";
import CanvasActions from "./components/CanvasActions";
import { isLiveMode, probeWriteSupport } from "./lib/registry-api";
import { DEMO_CHAT, SNAPSHOT_DOCUMENTS } from "./lib/snapshot-api";
import adcSnapshot from "./data/adc-snapshot.json";
const ADC_SNAPSHOT = adcSnapshot;
import { createRegistryController, INITIAL_TAB, TAB_ORDER, EXPORT_TARGET } from "./lib/registry-flow";
import { saveCanvas, executeCommand } from "./lib/commands-api";
import { saveMaterializedView, executeMvCommand, publishBlockers } from "./lib/mv-api";
import { saveAggregateDesign, executeAggCommand } from "./lib/agg-api";
import { saveCommandApi, executeCmdCommand } from "./lib/cmd-api";
import { saveQueryApi, executeQueryCommand } from "./lib/query-api";
import { initBC, initAgg, initCmd, initMV, initQuery } from "./lib/schema";
import { bcToMd, aggToMd, cmdToMd, mvToMd, queryToMd } from "./lib/markdown";
import { downloadMd } from "./lib/download";

// ─── Tab definitions (порядок — канон: 4 = Query API, 5 = MV) ──────

const TAB_META = {
  ctx: { label: "0. Контекст", icon: "◉" },
  bc: { label: "1. BC Canvas", icon: "◆" },
  agg: { label: "2. Aggregate", icon: "◈" },
  cmd: { label: "3. Command API", icon: "▶" },
  query: { label: "4. Query API", icon: "◁" },
  mv: { label: "5. MV", icon: "◫" },
};

const TABS = TAB_ORDER.map((id) => ({ id, ...TAB_META[id] }));

const EXPORT_FNS = {
  bc: { fn: bcToMd, file: "1-bounded-context-canvas.md" },
  agg: { fn: aggToMd, file: "2-aggregate-design-canvas.md" },
  cmd: { fn: cmdToMd, file: "3-command-api.md" },
  query: { fn: queryToMd, file: "4-query-api.md" },
  mv: { fn: mvToMd, file: "5-materialized-views.md" },
};

// ─── App ────────────────────────────────────────────────────────────

export default function App() {
  const [tab, setTab] = useState(INITIAL_TAB);

  // Общий designId пяти артефактов (инвариант клиента, контракт 3-command-api §4)
  const [designId, setDesignId] = useState(null);

  const [bc, setBc] = useState(initBC);
  const [agg, setAgg] = useState(initAgg);
  const [cmd, setCmd] = useState(initCmd);
  const [mv, setMv] = useState(initMV);
  const [query, setQuery] = useState(initQuery);

  const [toast, setToast] = useState(null);
  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  };

  /* Вкладка Aggregate (FE-011): демо Chat → форма initAgg (единственный контекст с демо-набором 5 вкладок);
     иначе — агрегаты из снимка «как есть». Выбранный реальный контекст фильтрует список по contextName,
     иначе показываются все 14. Форму не выдумываем: canonical структуру подтверждает человек (6cca7d9e). */
  const aggDemoMode = designId === DEMO_CHAT.designId;
  // В live-режиме для выбранного контекста Aggregate редактируем (форма + панель), иначе — снимок.
  const aggEditable = aggDemoMode || Boolean(agg._apiId) || (isLiveMode() && Boolean(designId));
  const aggregatesForCurrentContext = useMemo(() => {
    const all = ADC_SNAPSHOT.items;
    const ctxName = bc?._designId && designId ? SNAPSHOT_DOCUMENTS.find((d) => d.designId === designId)?.name : null;
    const filtered = ctxName ? all.filter((a) => a.contextName === ctxName) : all;
    return filtered.length ? filtered : all;
  }, [designId, bc?._designId]);
  const [aggSelectedKey, setAggSelectedKey] = useState(null);
  useEffect(() => setAggSelectedKey(null), [designId]);

  // Map tab → state for export
  const stateMap = { bc, agg, cmd, mv, query };

  /* Реестр: логика «выбрать / создать» — в registry-flow (контракт 4-query-api §2, §6) */
  const registry = createRegistryController({
    designId,
    setDesignId, setTab, setBc, setAgg, setCmd, setMv, setQuery, showToast,
  });

  const handleExport = () => {
    const key = EXPORT_TARGET(tab); // вкладка 0 (реестр) не экспортируется
    if (!key) return;
    const { fn, file } = EXPORT_FNS[key];
    downloadMd(file, fn(stateMap[key]));
    showToast(`✓ ${file}`);
  };

  const handleExportAll = () => {
    Object.entries(EXPORT_FNS).forEach(([key, { fn, file }], i) => {
      setTimeout(() => downloadMd(file, fn(stateMap[key])), i * 120);
    });
    showToast("✓ Все 5 файлов скачаны");
  };

  const handleReset = () => {
    setBc(initBC());
    setAgg(initAgg());
    setCmd(initCmd());
    setMv(initMV());
    setQuery(initQuery());
    showToast("Канвасы очищены");
  };

  /* Команды авторинга (общий движок): BCC — commands-api, MV — mv-api (FE-010: publishBlockers).
     Write заблокирован, пока включён read-only preview (FE-007: на шлюзе только GET). */
  // Write разрешён, если шлюз принимает POST (probe) — догадка «live = read-only» устарела после DO-002.
  // Не-live (демо/снимок) — писать в локальный мок можно всегда.
  const [writeSupport, setWriteSupport] = useState(isLiveMode() ? null : true);
  useEffect(() => {
    let alive = true;
    if (!isLiveMode()) { setWriteSupport(true); return undefined; }
    probeWriteSupport().then((ok) => { if (alive) setWriteSupport(ok); });
    return () => { alive = false; };
  }, []);
  const writeEnabled = writeSupport === true;
  const applyDocCommand = (doc, setDoc, executor, noun) => (kind, extra = {}) => async () => {
    const { next, response } = await executor(kind, doc, { designId, writeEnabled, ...extra });
    setDoc(next);
    const label = { save: next._apiVersion === 1 ? "создан" : "черновик сохранён", publish: "опубликован", revise: "возвращён в черновик", deprecate: "помечен устаревшим" }[kind];
    showToast(`✓ ${noun} ${label}: v${response.version} · ${response.status}${response.result === "WithWarnings" ? ` ⚠ ${response.reasons.join("; ")}` : ""}`);
  };
  const applyCommand = (kind, extra = {}) =>
    applyDocCommand(bc, setBc, (k, d, o) => (k === "save" ? saveCanvas(d, o) : executeCommand(k, d, o)), "Канвас")(kind, extra);
  // ADC/Command/Query (FE-002/003/004): те же пять команд, свои API-модули; ADC требует aggregateKey
  const applyAggCommand = (kind, extra = {}) =>
    applyDocCommand(agg, setAgg, (k, d, o) => (k === "save" ? saveAggregateDesign(d, { ...o, aggregateKey: agg.aggregateKey ?? null }) : executeAggCommand(k, d, { ...o, aggregateKey: agg.aggregateKey ?? null })), "ADC-документ")(kind, extra);
  const applyCmdCommand = (kind, extra = {}) =>
    applyDocCommand(cmd, setCmd, (k, d, o) => (k === "save" ? saveCommandApi(d, o) : executeCmdCommand(k, d, o)), "Command API")(kind, extra);
  const applyQueryCommand = (kind, extra = {}) =>
    applyDocCommand(query, setQuery, (k, d, o) => (k === "save" ? saveQueryApi(d, o) : executeQueryCommand(k, d, o)), "Query API")(kind, extra);
  const applyMvCommand = (kind, extra = {}) =>
    applyDocCommand(mv, setMv, (k, d, o) => (k === "save" ? saveMaterializedView(d, o) : executeMvCommand(k, d, o)), "MV")(kind, extra);

  return (
    <div className="min-h-screen font-sans">
      {/* ─── Header ───────────────────────────────────────────── */}
      <header className="bg-slate-900 text-white">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-amber-500 flex items-center justify-center text-slate-900 font-bold text-sm">
              D³
            </div>
            <div>
              <div className="font-bold text-sm tracking-wide">DDD Discovery Canvas</div>
              <div className="text-xs text-slate-400">
                Event-Driven Microservices · DigiTFactory
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleReset}
              className="px-3 py-1.5 text-xs bg-slate-700 hover:bg-slate-600 rounded-md
                text-slate-300 transition-colors"
            >
              ↺ Очистить
            </button>
            <button
              onClick={handleExport}
              className="px-3 py-1.5 text-xs bg-indigo-600 hover:bg-indigo-500 rounded-md
                text-white font-medium transition-colors"
            >
              ↓ Скачать .md
            </button>
            <button
              onClick={handleExportAll}
              className="px-3 py-1.5 text-xs bg-amber-500 hover:bg-amber-400 rounded-md
                text-slate-900 font-medium transition-colors"
            >
              ↓ Все 5
            </button>
            {/* ApiPanel (sectional-клиент bc-api.js → localhost:5000, POST) не монтируется в read-only preview:
                write-путь заблокирован на шлюзе (preview-slice-bcc.md). Полное удаление клиента — FE-001. */}
          </div>
        </div>

        {/* ─── Tabs ─────────────────────────────────────────── */}
        <div className="max-w-7xl mx-auto px-4 flex gap-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`px-4 py-2 text-xs font-medium rounded-t-lg transition-all ${
                tab === t.id
                  ? "bg-white text-slate-900 shadow-sm"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800"
              }`}
            >
              <span className="mr-1.5">{t.icon}</span>
              {t.label}
            </button>
          ))}
        </div>
      </header>

      {/* ─── Flow indicator ───────────────────────────────────── */}
      <div className="max-w-7xl mx-auto px-4 py-2">
        <div className="flex items-center gap-1 text-xs text-slate-400 overflow-x-auto">
          {TABS.map((t, i) => (
            <span key={t.id} className="flex items-center gap-1 whitespace-nowrap">
              <span
                className={`px-2 py-0.5 rounded ${
                  tab === t.id
                    ? "bg-slate-800 text-white font-medium"
                    : "bg-white text-slate-500"
                }`}
              >
                {t.label}
              </span>
              {i < TABS.length - 1 && <span className="text-slate-300">→</span>}
            </span>
          ))}
        </div>
      </div>

      {/* ─── Canvas area ──────────────────────────────────────── */}
      <main className="max-w-7xl mx-auto px-4 pb-8">
        {tab === "ctx" && (
          <ContextRegistry
            designId={designId}
            onSelectItem={registry.selectItem}
            onCreate={registry.create}
            showToast={showToast}
          />
        )}
        {tab === "bc" && (
          <>
            <CanvasActions
              bc={bc}
              onSave={applyCommand("save")}
              onPublish={applyCommand("publish")}
              onRevise={applyCommand("revise")}
              onDeprecate={(reason) => applyCommand("deprecate", { reason })()}
              showToast={showToast}
            />
            <BoundedContextCanvas data={bc} setData={setBc} />
          </>
        )}
        {tab === "agg" && (aggEditable ? (
          <>
            <CanvasActions
              bc={agg}
              docLabel="ADC-документ"
              onSave={applyAggCommand("save")}
              onPublish={applyAggCommand("publish")}
              onRevise={applyAggCommand("revise")}
              onDeprecate={(reason) => applyAggCommand("deprecate", { reason })()}
              showToast={showToast}
            />
            <AggregateCanvas data={agg} setData={setAgg} />
          </>
        ) : (
          <AggregateSnapshot
            aggregates={aggregatesForCurrentContext}
            selectedKey={aggSelectedKey}
            onSelect={setAggSelectedKey}
          />
        ))}
        {tab === "cmd" && (
          <>
            <CanvasActions
              bc={cmd}
              docLabel="Command API"
              onSave={applyCmdCommand("save")}
              onPublish={applyCmdCommand("publish")}
              onRevise={applyCmdCommand("revise")}
              onDeprecate={(reason) => applyCmdCommand("deprecate", { reason })()}
              showToast={showToast}
            />
            <CommandApiCanvas data={cmd} setData={setCmd} />
          </>
        )}
        {tab === "mv" && (
          <>
            <CanvasActions
              bc={mv}
              docLabel="MV-документ"
              onSave={applyMvCommand("save")}
              onPublish={applyMvCommand("publish")}
              onRevise={applyMvCommand("revise")}
              onDeprecate={(reason) => applyMvCommand("deprecate", { reason })()}
              publishBlockers={publishBlockers}
              showToast={showToast}
            />
            <MaterializedViewsCanvas data={mv} setData={setMv} />
          </>
        )}
        {tab === "query" && (
          <>
            <CanvasActions
              bc={query}
              docLabel="Query API"
              onSave={applyQueryCommand("save")}
              onPublish={applyQueryCommand("publish")}
              onRevise={applyQueryCommand("revise")}
              onDeprecate={(reason) => applyQueryCommand("deprecate", { reason })()}
              showToast={showToast}
            />
            <QueryApiCanvas data={query} setData={setQuery} />
          </>
        )}
      </main>

      {/* ─── Toast ────────────────────────────────────────────── */}
      {toast && (
        <div className="fixed bottom-6 right-6 bg-slate-900 text-white px-4 py-2 rounded-lg shadow-lg text-sm z-50 animate-bounce">
          {toast}
        </div>
      )}
    </div>
  );
}
