import { useState, useEffect } from "react";
import {
  BoundedContextCanvas,
  AggregateCanvas,
  CommandApiCanvas,
  MaterializedViewsCanvas,
  QueryApiCanvas,
  DeploymentProfileCanvas,
} from "./canvases";
import ContextRegistry from "./canvases/ContextRegistry";
import CanvasActions from "./components/CanvasActions";
import ApiContractPanel from "./components/ApiContractPanel";
import { isLiveMode, probeWriteSupport } from "./lib/registry-api";
import { liveJson, liveBase, liveOn } from "./lib/live-transport";
import { CommandError } from "./lib/command-engine";
import { createRegistryController, INITIAL_TAB, TAB_ORDER, EXPORT_TARGET } from "./lib/registry-flow";
import { saveCanvas, executeCommand, bcSaveBlockers } from "./lib/commands-api";
import { saveMaterializedView, executeMvCommand, publishBlockers, mvStateToDocument, materializedViewOpenApi, loadMvByDesignLive } from "./lib/mv-api";
import { saveAggregateDesign, executeAggCommand } from "./lib/agg-api";
import { saveCommandApi, executeCmdCommand, cmdStateToDocument, commandApiOpenApi, commandPublishBlockers } from "./lib/cmd-api";
import { saveQueryApi, executeQueryCommand, queryPublishBlockers, queryDraftBlockers, queryStateToDocument, queryApiOpenApi } from "./lib/query-api";
import { initBC, initAgg, initCmd, initMV, initQuery } from "./lib/schema";
import { initDeploymentProfile } from "./lib/deployment-profile";
import { snapshotAggregatesByProject, allSnapshotAggregates, adcSnapshotMeta } from "./lib/agg-from-snapshot";
import { aggStateFromSnapshot } from "./lib/agg-from-snapshot";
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
  prof: { label: "6. Профиль развёртывания", icon: "◱" },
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

export default function App({ initialTab = INITIAL_TAB }) {
  const [tab, setTab] = useState(initialTab);

  // Общий designId пяти артефактов (инвариант клиента, контракт 3-command-api §4)
  const [designId, setDesignId] = useState(null);

  const [bc, setBc] = useState(initBC);
  const [agg, setAgg] = useState(initAgg);
  const [cmd, setCmd] = useState(initCmd);
  const [mv, setMv] = useState(initMV);
  const [query, setQuery] = useState(initQuery);
  const [prof, setProf] = useState(initDeploymentProfile);

  /* Агрегаты выбранного контекста из снимка 03-ddd (материализованное представление):
     селектор на вкладке 2, чтобы открыть агрегат (например Message) и править его детали. */
  const [aggOptions, setAggOptions] = useState([]);

  const [toast, setToast] = useState(null);
  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  };

  /* Вкладка 2 (Aggregate) — та же форма initAgg, что была в каркасе: детали агрегата
     (VO, переходы, инварианты, политики, команды, события, размеры) редактируются.
     Для выбранного контекста форма заполняется документом сервиса (registry-flow), иначе — пустая. */

  // Map tab → state for export
  const stateMap = { bc, agg, cmd, mv, query };

  /* Реестр: логика «выбрать / создать» — в registry-flow (контракт 4-query-api §2, §6) */
  const registry = createRegistryController({
    designId,
    setDesignId, setTab, setBc, setAgg, setCmd, setMv, setQuery, showToast, setAggOptions,
  });

  /* Выбор агрегата контекста: форма заполняется из документа 03-ddd (снимок), детали редактируются. */
  const selectAggregate = (key) => {
    // агрегат может прийти из полного списка снимка (группировка по проектам, @LM fb24d3e2), а не только
    // из агрегатов выбранного контекста
    const opt = aggOptions.find((o) => o.key === key) ?? { key, aggregate: allSnapshotAggregates().find((a) => a.aggregateName === key) };
    const next = opt?.aggregate ? aggStateFromSnapshot(opt.aggregate) : null;
    if (next) {
      setAgg(next);
      showToast(`Агрегат: ${next.name || key}`);
    }
  };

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
              // FE-021: до шестого SHA правка полей владельца у существующего документа съедается noop-save
              saveBlockers={bcSaveBlockers}
              showToast={showToast}
            />
            <BoundedContextCanvas data={bc} setData={setBc} />
          </>
        )}
        {tab === "agg" && (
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
            {/* Агрегаты контекста из документа 03-ddd: открыть агрегат и править его детали.
                Данные перенесены из снимка (материализованного представления) — плашка честно об этом говорит. */}
            {/* Селектор агрегатов виден всегда, когда в снимке есть агрегаты: владелец должен УВИДЕТЬ группы
                проектов (в т.ч. DTF), даже не выбирая контекст (@LM fb24d3e2). */}
            {(snapshotAggregatesByProject().some((g) => g.items.length > 0) || agg._fromSnapshot) && (
              <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
                {snapshotAggregatesByProject().some((g) => g.items.length > 0) && (
                  <label className="flex items-center gap-2 text-slate-600">
                    Агрегат (по проектам):
                    <select
                      className="border border-slate-300 rounded-md px-2 py-1 text-xs bg-white"
                      value={agg._aggregateKey ?? ""}
                      onChange={(e) => selectAggregate(e.target.value)}
                    >
                      <option value="">— не выбран —</option>
                      {/* Агрегаты сгруппированы ПО ПРОЕКТАМ (@LM fb24d3e2): в режиме снимка иначе не видно
                          агрегатов DTF, пока не совпадёт имя контекста. optgroup — группа проекта, «Проект не указан» — честная. */}
                      {snapshotAggregatesByProject().map((g) => (
                        <optgroup key={g.key || "__none"} label={`${g.title} (${g.items.length})`}>
                          {g.items.map((a) => (
                            <option key={a.aggregateName} value={a.aggregateName}>
                              {a.aggregateName}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                )}
                {aggOptions.length === 1 && <span className="text-slate-600">Агрегат: <span className="font-medium">{aggOptions[0].key}</span></span>}
                {/* Бейдж снимка ADC (@LM 8d6d642a): владелец должен видеть ВРЕМЯ снимка и что DTF-агрегаты
                    в нём есть, а не гадать, почему группа пустая. */}
                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600" data-adc-snapshot>
                  {`снимок ADC от ${String(adcSnapshotMeta().fetchedAt).slice(0, 16).replace("T", " ")}Z · ${adcSnapshotMeta().count} агрегатов`}
                  {adcSnapshotMeta().byProject?.DTF ? ` · DTF ${adcSnapshotMeta().byProject.DTF}` : ""}
                </span>                {agg._fromSnapshot && (
                  <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900" title={`Перенесено из документа ${agg._origin}; сохраните черновик, чтобы завести документ на сервере`}>
                    заполнено из снимка 03-ddd · {agg._origin}
                  </span>
                )}
              </div>
            )}
            <AggregateCanvas data={agg} setData={setAgg} />
          </>
        )}
        {tab === "cmd" && (
          <>
            <CanvasActions
              bc={cmd}
              docLabel="Command API"
              extra={<ApiContractPanel loadMv={liveOn() && designId ? () => loadMvByDesignLive(designId) : null} openapi={commandApiOpenApi(cmdStateToDocument(cmd))} docLabel="Command API" fileName="command-api.openapi.json" liveBase={liveOn() ? liveBase("command-apis") : ""} openapiPath={cmd._apiId ? `/${cmd._apiId}/openapi` : "/{id}/openapi"} liveHint={liveOn() ? "сначала сохраните документ — живая спека отдаётся по {id}" : "живой источник доступен при настроенном шлюзе"} loadLive={liveOn() && cmd._apiId ? () => liveJson("command-apis", "GET", `/${cmd._apiId}/openapi`, undefined, CommandError) : null} />}
              onSave={applyCmdCommand("save")}
              onPublish={applyCmdCommand("publish")}
              // FE-023: блокеры публикации по канону — «≥1 endpoint ИЛИ явная причина отсутствия»
              publishBlockers={commandPublishBlockers}
              onRevise={applyCmdCommand("revise")}
              onDeprecate={(reason) => applyCmdCommand("deprecate", { reason })()}
              showToast={showToast}
            />
            <CommandApiCanvas data={cmd} setData={setCmd} />
          </>
        )}
        {tab === "prof" && (
          <DeploymentProfileCanvas data={prof} setData={setProf} />
        )}
        {tab === "mv" && (
          <>
            <CanvasActions
              bc={mv}
              docLabel="MV-документ"
              extra={<ApiContractPanel loadMv={liveOn() && designId ? () => loadMvByDesignLive(designId) : null} openapi={materializedViewOpenApi(mvStateToDocument(mv))} docLabel="MV" fileName="materialized-views.openapi.json" liveBase={liveOn() ? liveBase("materialized-views") : ""} openapiPath={mv._apiId ? `/${mv._apiId}/openapi` : "/{id}/openapi"} liveHint={liveOn() ? "сначала сохраните документ — живая спека отдаётся по {id}" : "живой источник доступен при настроенном шлюзе"} loadLive={liveOn() && mv._apiId ? () => liveJson("materialized-views", "GET", `/${mv._apiId}/openapi`, undefined, CommandError) : null} />}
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
              extra={<ApiContractPanel loadMv={liveOn() && designId ? () => loadMvByDesignLive(designId) : null} openapi={queryApiOpenApi(queryStateToDocument(query))} docLabel="Query API" fileName="query-api.openapi.json" liveBase={liveOn() ? liveBase("query-apis") : ""} openapiPath={query._apiId ? `/${query._apiId}/openapi` : "/{id}/openapi"} liveHint={liveOn() ? "сначала сохраните документ — живая спека отдаётся по {id}" : "живой источник доступен при настроенном шлюзе"} loadLive={liveOn() && query._apiId ? () => liveJson("query-apis", "GET", `/${query._apiId}/openapi`, undefined, CommandError) : null} />}
              onSave={applyQueryCommand("save")}
              onPublish={applyQueryCommand("publish")}
              onRevise={applyQueryCommand("revise")}
              onDeprecate={(reason) => applyQueryCommand("deprecate", { reason })()}
              publishBlockers={queryPublishBlockers}
              saveBlockers={queryDraftBlockers}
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
