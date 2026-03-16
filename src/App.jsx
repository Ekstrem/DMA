import { useState } from "react";
import {
  BoundedContextCanvas,
  AggregateCanvas,
  CommandApiCanvas,
  MaterializedViewsCanvas,
  QueryApiCanvas,
} from "./canvases";
import { initBC, initAgg, initCmd, initMV, initQuery } from "./lib/schema";
import { bcToMd, aggToMd, cmdToMd, mvToMd, queryToMd } from "./lib/markdown";
import { demoBc, demoAgg, demoCmd, demoMv, demoQuery } from "./lib/demo-data";
import { downloadMd } from "./lib/download";
import ApiPanel from "./components/ApiPanel";

// ─── Tab definitions ────────────────────────────────────────────────

const TABS = [
  { id: "bc", label: "1. BC Canvas", icon: "◆" },
  { id: "agg", label: "2. Aggregate", icon: "◈" },
  { id: "cmd", label: "3. Command API", icon: "▶" },
  { id: "mv", label: "4. MV", icon: "◫" },
  { id: "query", label: "5. Query API", icon: "◁" },
];

const EXPORT_MAP = {
  bc: { fn: bcToMd, file: "1-bounded-context-canvas.md" },
  agg: { fn: aggToMd, file: "2-aggregate-design-canvas.md" },
  cmd: { fn: cmdToMd, file: "3-command-api.md" },
  mv: { fn: mvToMd, file: "4-materialized-views.md" },
  query: { fn: queryToMd, file: "5-query-api.md" },
};

// ─── App ────────────────────────────────────────────────────────────

export default function App() {
  const [tab, setTab] = useState("bc");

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

  // Map tab → state for export
  const stateMap = { bc, agg, cmd, mv, query };

  const handleExport = () => {
    const { fn, file } = EXPORT_MAP[tab];
    downloadMd(file, fn(stateMap[tab]));
    showToast(`✓ ${file}`);
  };

  const handleExportAll = () => {
    Object.entries(EXPORT_MAP).forEach(([key, { fn, file }], i) => {
      setTimeout(() => downloadMd(file, fn(stateMap[key])), i * 120);
    });
    showToast("✓ Все 5 файлов скачаны");
  };

  const handleLoadDemo = () => {
    setBc(demoBc());
    setAgg(demoAgg());
    setCmd(demoCmd());
    setMv(demoMv());
    setQuery(demoQuery());
    showToast("✓ Демо-данные Chat загружены");
  };

  const handleReset = () => {
    setBc(initBC());
    setAgg(initAgg());
    setCmd(initCmd());
    setMv(initMV());
    setQuery(initQuery());
    showToast("Канвасы очищены");
  };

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
              onClick={handleLoadDemo}
              className="px-3 py-1.5 text-xs bg-slate-700 hover:bg-slate-600 rounded-md
                text-slate-200 transition-colors"
            >
              ⚡ Демо (Chat)
            </button>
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
            <div className="w-px h-5 bg-slate-600" />
            <ApiPanel bcData={bc} onLoadBc={setBc} showToast={showToast} />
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
        {tab === "bc" && <BoundedContextCanvas data={bc} setData={setBc} />}
        {tab === "agg" && <AggregateCanvas data={agg} setData={setAgg} />}
        {tab === "cmd" && <CommandApiCanvas data={cmd} setData={setCmd} />}
        {tab === "mv" && <MaterializedViewsCanvas data={mv} setData={setMv} />}
        {tab === "query" && <QueryApiCanvas data={query} setData={setQuery} />}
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
