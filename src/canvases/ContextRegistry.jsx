import React, { useState, useEffect } from "react";
import { Section } from "../components";
import { listCanvases, isLiveMode } from "../lib/registry-api";
import { SNAPSHOT_META, SNAPSHOT_STALE } from "../lib/snapshot-api";
import { registryModeLabel, groupByProject, classificationLabelOf, staleLabel, staleHint, formatGroupCount } from "../lib/registry-flow";
import RegistrySettings from "./RegistrySettings";

/**
 * Вкладка 0 — реестр ограниченных контекстов (выбор существующего или создание нового).
 *
 * Контракт read-side: Loop/docs/arch/design/bounded-context-canvas/4-query-api.md (rev 0.3):
 *   GET /api/v1/bounded-contexts?designId=&status=&q=&page=&pageSize= → CanvasListResponse
 *   { items: CanvasListItem[], total, page, pageSize }; total — полный после фильтров.
 * Карточка = designId + name + status (+ version/updatedAt). Выбор по designId, не по имени (§2.2).
 * Выбор не меняет состояние и не вызывает Start (§6.2–6.3).
 *
 * Live-режим (задан Base URL + ключ) → реальный GET через Gravitee (preview stand, только GET).
 * Иначе — мок в форме контракта. Компонент одинаков в обоих режимах (FE-006/FE-007).
 */

function statusBadge(status) {
  const cls =
    status === "Draft" ? "bg-amber-100 text-amber-700" :
    status === "Published" ? "bg-emerald-100 text-emerald-700" :
    status === "Deprecated" ? "bg-slate-200 text-slate-600" :
    "bg-slate-100 text-slate-600";
  return <span className={`px-2 py-0.5 rounded text-xs font-medium ${cls}`}>{status}</span>;
}

export default function ContextRegistry({ designId, onSelectItem, onCreate, showToast }) {
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [state, setState] = useState({ status: "loading", data: null, error: null });
  const [busyId, setBusyId] = useState(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [live, setLive] = useState(isLiveMode());
  const [openKey, setOpenKeyRaw] = useState(designId ? "__auto" : null);
  const [historyOpen, setHistoryOpen] = useState(false); // «История проб» свёрнута по умолчанию (@LM d692c510)

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q), 250);
    return () => clearTimeout(t);
  }, [q]);

  const reload = () => setLive(isLiveMode());

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading", data: null, error: null });
    listCanvases({ q: debouncedQ }) // без page/pageSize: нужен ВЕСЬ реестр, иначе витрина обрезает группы (2026-12-13)
      .then((data) => !cancelled && setState({ status: "ready", data, error: null }))
      .catch((e) => !cancelled && setState({ status: "error", data: null, error: e }));
    return () => {
      cancelled = true;
    };
  }, [debouncedQ, live]);

  const handleSelect = async (item) => {
    setBusyId(item.id);
    try {
      await onSelectItem(item);
    } finally {
      setBusyId(null);
    }
  };

  const items = state.data?.items ?? [];
  // ДЕМО отдельно от реестра (@LM 6907b9f5): владелец читает «Всего» как число РЕЕСТРА. Демо-набор —
  // не реестровый документ, поэтому в «Всего» он не входит, а показывается отдельной пометкой.
  // ВЕРСИЯ ЗАГРУЖЕННОГО БАНДЛА (@LM 448adbd9): GitHub Pages не даёт управлять Cache-Control (_headers не
  // поддерживается, замер: index и ассет — max-age=600), поэтому класс «владелец до 10 минут видит старый
  // манифест» на Pages не устранить заголовками. Дешёвое лечение — печатать хеш ЗАГРУЖЕННОГО бандла:
  // «загружен BLOhgbo6 / ожидался ‹новый›» читается одной строкой и снимает спор «кэш или дефект».
  // ИСТОЧНИК И ВРЕМЯ ДАННЫХ В БЕЙДЖЕ (@LM b04c6e77): владелец на Pages видит СНИМОК, а не реестр, поэтому
  // его цифры отстают до следующего деплоя — «не вижу новый контекст» иначе повторяется как класс.
  // Печатаем рядом с хешем сборки: «снимок от <ts>» либо «live, загружено <ts>».
  const loadedAt = (() => {
    const d = new Date();
    return d.toISOString().slice(0, 16).replace("T", " ") + "Z";
  })();
  const sourceLabel = isLiveMode()
    ? `live, загружено ${loadedAt}`
    : `снимок от ${String(SNAPSHOT_META?.fetchedAt ?? "").slice(0, 16).replace("T", " ")}Z`;
  const buildTag = (() => {
    try {
      if (typeof document === "undefined") return "";
      const src = [...document.querySelectorAll("script[src]")].map((s) => s.src).find((u) => /\/assets\//.test(u)) ?? "";
      return (src.match(/index-([A-Za-z0-9_-]+)\.js/) ?? [])[1] ?? "";
    } catch {
      return "";
    }
  })();
  const demoCount = items.filter((it) => it?.demo === true).length;
  const registryItems = items.filter((it) => it?.demo !== true);
  const registryTotal = Math.max((state.data?.total ?? 0) - demoCount, registryItems.length);
  // DoR §9.1 (@LM d692c510): СПИСОК ПО УМОЛЧАНИЮ — ТОЛЬКО АКТИВНЫЕ. Deprecated — это история ПРОБ
  // (60 строк: 43 «FE021 noop-probe», 4 «FE-001 stage2 probe», 8 «Probe …» @AR и т.д.; продуктовых deprecated —
  // ноль). Владелец на скрине видел их как КОНТЕКСТЫ — это дефект отображения, а не данных: зачистки нет,
  // Deprecated терминален и DELETE-маршрута нет. Поэтому они уходят в СВЁРНУТУЮ секцию «История проб (N)».
  const activeItems = items.filter((it) => String(it?.status ?? "") !== "Deprecated");
  const deprecatedItems = items.filter((it) => String(it?.status ?? "") === "Deprecated");
  const groups = groupByProject(activeItems);
  // Пожелание владельца 2026-12-11: «смотрю субдомен DTF, остальные свёрнуты». Режим «один открыт».
  // Сворачиваем самый нижний уровень, который реально есть в данных: субдомены, если они заполнены
  // (иначе их строки не рисуются), иначе — сами проекты. Ничего не выдумываем: на стенде субдоменов
  // пока нет ни у одного документа (project есть у 5, DTF) — тогда сворачиваются проекты.
  // По умолчанию открыт уровень, где лежит ТЕКУЩИЙ дизайн, иначе — ничего не раскрыто.
  const keyOf = (pk, sk) => (sk === undefined ? `p:${pk}` : `${pk}||${sk}`);
  const currentKey = (() => {
    if (!designId) return null;
    for (const g of groups) {
      for (const sg of g.subgroups ?? [{ key: null, items: g.items }]) {
        if (sg.items.some((it) => it.designId === designId)) {
          return g.subgroups ? keyOf(g.key, sg.key) : keyOf(g.key);
        }
      }
    }
    return null;
  })();
  const effectiveOpen = openKey === "__auto" ? currentKey : openKey;
  const toggle = (k) => setOpenKeyRaw((prev) => {
    const cur = prev === "__auto" ? currentKey : prev;
    return cur === k ? null : k; // «один открыт»: закрыл — всё свёрнуто
  });

  // активные (не Deprecated) по загруженному списку — чтобы «Всего: 89» не читалось как 89 контекстов
  const activeTotal = registryItems.filter((it) => String(it?.status ?? "") !== "Deprecated").length;
  // объявленные reuse-фикстуры приборов — отдельная категория в подписи (@AR ced25c7d)
  const fixtureTotal = registryItems.filter((it) => String(it?.status ?? "") !== "Deprecated" && it?._sourceFields?.["probe.reuse"] === true).length;
  const err = state.error;

  return (
    <div className="grid grid-cols-3 gap-3">
      <Section title="0. Реестр контекстов" color="amber" span={3} hint="Выбрать существующий или создать новый дизайн">
        <div className="flex gap-2 mb-3 items-center">
          <input
            className="flex-1 border border-slate-300 rounded-md px-3 py-1.5 text-sm focus:ring-2 focus:ring-amber-400 focus:outline-none"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Поиск по имени (q)…"
          />
          <button
            onClick={onCreate}
            className="px-4 py-1.5 text-sm rounded-md bg-amber-500 hover:bg-amber-400 text-slate-900 font-medium transition-colors whitespace-nowrap"
          >
            + Создать новый
          </button>
          <button
            onClick={() => setSettingsOpen(true)}
            title="Base URL и ключ Gravitee"
            className="px-3 py-1.5 text-sm rounded-md bg-slate-200 hover:bg-slate-300 text-slate-700 transition-colors"
          >
            ⚙
          </button>
        </div>

        <div className="mb-3 flex items-center gap-2 text-xs">
          {live ? (
            <span data-registry-mode className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 font-medium" title="Реестр через Gravitee; доступность записи определяется пробным POST к шлюзу (плашка в панели канваса)">
              {registryModeLabel(true)}
            </span>
          ) : (
            <span data-registry-mode className="px-2 py-0.5 rounded bg-slate-100 text-slate-600 font-medium" title="Снимок preview-стенда (FE-011): реальные документы, без ключей и сети; обновляется npm run snapshot">
              {registryModeLabel(false, SNAPSHOT_META)}
            </span>
          )}
          {!live && (
            <span className="text-slate-400 text-xs" title="Снимок preview-стенда: те же документы, без ключей и сети. Обновление: npm run snapshot">
              — те же документы, что на стенде
            </span>
          )}
          {!live && staleLabel(SNAPSHOT_STALE) && (
            <span
              className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 text-xs font-medium"
              title={staleHint(SNAPSHOT_STALE)}
            >
              ⚠ {staleLabel(SNAPSHOT_STALE)}
            </span>
          )}
          {designId && (
            <span className="text-slate-500">
              Текущий дизайн: <span className="font-mono">{designId}</span>
            </span>
          )}
        </div>

        <div className="border border-slate-200 rounded-lg overflow-hidden">
          {state.status === "loading" && (
            <div className="px-4 py-6 text-sm text-slate-400 text-center">Загрузка реестра…</div>
          )}
          {state.status === "error" && (
            <div className="px-4 py-3 text-sm text-red-600 text-center">
              {err?.status === 401 || err?.status === 403
                ? `Нет доступа к реестру (HTTP ${err.status}): проверьте ключ в настройках ⚙`
                : `Ошибка загрузки реестра${err?.status ? ` (HTTP ${err.status})` : ""}: ${err?.message}`}
            </div>
          )}
          {state.status === "ready" && items.length === 0 && (
            <div className="px-4 py-6 text-sm text-slate-400 text-center">
              Реестр пуст — на стенде ещё нет сохранённых контекстов.
              <div className="text-xs mt-1">Создайте новый дизайн или дождитесь загрузки Draft (MRD-002).</div>
            </div>
          )}
          {state.status === "ready" && items.length > 0 && (
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Проект / субдомен / контекст</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Статус</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Версия</th>
                  <th className="px-3 py-2 text-left text-xs font-medium text-slate-500">Обновлён</th>
                  <th className="px-3 py-2 text-right text-xs font-medium text-slate-500"></th>
                </tr>
              </thead>
              {/* FE-013: ПРОЕКТ → СУБДОМЕН (владелец 2026-12-10 14:40: «по субдоменам, на первом шаге — по проектам»).
                  classification — только метка на карточке. Один tbody на проект — валидный HTML. */}
              {groups.map((g) => {
                // проект сворачивается сам, только если субдоменов нет (иначе сворачиваются они)
                const projectKey = keyOf(g.key);
                const projectCollapsible = !g.subgroups;
                const projectOpen = effectiveOpen === projectKey;
                return (
                <tbody key={g.key}>
                  <tr
                    className={`border-t border-slate-200 bg-slate-100/70 ${projectCollapsible ? "cursor-pointer select-none hover:bg-slate-200/70" : ""}`}
                    onClick={projectCollapsible ? () => toggle(projectKey) : undefined}
                    data-registry-project={g.title}
                    data-open={projectCollapsible ? (projectOpen ? "true" : "false") : undefined}
                  >
                    <td colSpan={5} className="px-3 py-1.5">
                      {projectCollapsible && (
                        <span className="inline-block w-4 text-slate-400 text-xs" aria-hidden="true">{projectOpen ? "▾" : "▸"}</span>
                      )}
                      <span className="text-xs font-semibold text-slate-600">{g.title}</span>
                      <span className="ml-2 text-xs text-slate-400" data-group-count={g.title}>{formatGroupCount(g.count, g.active, g.fixtures)}</span>
                    </td>
                  </tr>
                  {(g.subgroups ?? [{ key: null, title: null, items: g.items }]).map((sg) => {
                    const subKey = g.subgroups ? keyOf(g.key, sg.key) : null;
                    const subOpen = subKey !== null && effectiveOpen === subKey;
                    return (
                    <React.Fragment key={sg.key ?? "__all"}>
                      {sg.title !== null && (
                        <tr
                          className="border-t border-slate-100 bg-slate-50/60 cursor-pointer select-none hover:bg-slate-100/80"
                          onClick={() => toggle(subKey)}
                          data-registry-subgroup={sg.title}
                          data-open={subOpen ? "true" : "false"}
                        >
                          <td colSpan={5} className="px-3 py-1 pl-7">
                            <span className="inline-block w-4 text-slate-400 text-xs" aria-hidden="true">{subOpen ? "▾" : "▸"}</span>
                            <span className="text-xs font-medium text-slate-500">{sg.title}</span>
                            <span className="ml-2 text-xs text-slate-400">{formatGroupCount(sg.count ?? sg.items.length, sg.active ?? sg.items.length, sg.fixtures ?? 0)}</span>
                          </td>
                        </tr>
                      )}
                      {(sg.title === null ? projectOpen || !projectCollapsible : subOpen) && sg.items.map((item) => {
                        const cls = classificationLabelOf(item);
                        return (
                          <tr
                            key={item.designId}
                            className={`border-t border-slate-100 hover:bg-slate-50 ${item.designId === designId ? "bg-amber-50" : ""}`}
                          >
                            <td className="px-3 py-2 font-medium">
                              {item.name}
                              {cls && (
                                <span className="ml-2 px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 text-[11px] align-middle" title="Стратегическая классификация (метка, не группа)">
                                  {cls}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2">{statusBadge(item.status)}</td>
                            <td className="px-3 py-2 text-slate-500">{item.version}</td>
                            <td className="px-3 py-2 text-slate-400 text-xs">{item.updatedAt}</td>
                            <td className="px-3 py-2 text-right">
                              <button
                                onClick={() => handleSelect(item)}
                                disabled={busyId === item.id}
                                className="px-2 py-1 text-xs rounded bg-indigo-100 hover:bg-indigo-200 disabled:bg-slate-100 disabled:text-slate-400 text-indigo-700 font-medium"
                              >
                                {busyId === item.id ? "Загрузка…" : "Выбрать"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                    );
                  })}
                </tbody>
                );
              })}
            </table>
          )}
          {/* ИСТОРИЯ ПРОБ — свёрнутая секция (DoR §9.1, @LM d692c510). Владелец видел эти строки как контексты;
              на самом деле это следы контрактных проб: Deprecated терминален, DELETE-маршрута нет, поэтому они
              остаются в реестре навсегда. Показываем отдельно, по умолчанию свёрнуто, с явной подписью. */}
          {state.status === "ready" && deprecatedItems.length > 0 && (
            <div className="mt-3 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setHistoryOpen((v) => !v)}
                data-registry-history-toggle
                data-open={historyOpen ? "true" : "false"}
                className="w-full text-left px-3 py-2 text-xs text-slate-500 hover:bg-slate-50 select-none"
              >
                <span className="inline-block w-4 text-slate-400" aria-hidden="true">{historyOpen ? "▾" : "▸"}</span>
                <span className="font-medium" data-registry-history-count>{`История проб (${deprecatedItems.length})`}</span>
                <span className="ml-2 text-slate-400">— это не контексты: следы контрактных проб в статусе Deprecated (удаления в реестре нет)</span>
              </button>
              {historyOpen && (
                <table className="w-full text-xs text-slate-500" data-registry-history>
                  <tbody>
                    {deprecatedItems.map((item) => (
                      <tr key={item.designId} className="border-t border-slate-100">
                        <td className="px-3 py-1 pl-7">{item.name}</td>
                        <td className="px-3 py-1">{statusBadge(item.status)}</td>
                        <td className="px-3 py-1 text-slate-400">{item.updatedAt}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>

        {state.status === "ready" && (
          <div className="mt-2 flex justify-between text-xs text-slate-400">
            {/* ГЛАВНОЕ ЧИСЛО — КОНТЕКСТЫ (@AR a61e9a20): владелец читает «Всего» как число документов, а
                total считает ЗАПИСИ (designId × apiVersion) и включает Deprecated — после каждой пробы он
                растёт навсегда (§9b). Поэтому главным печатаем число активных контекстов, записи — вторично. */}
            <span data-registry-total>Контекстов: {activeTotal}</span>
            <span data-registry-rows>{`записей: ${registryTotal}${deprecatedItems.length > 0 ? ` (включая историю проб: ${deprecatedItems.length})` : ""}`}</span>
            {fixtureTotal > 0 && <span data-registry-fixtures>{`(из них фикстур: ${fixtureTotal})`}</span>}
            {demoCount > 0 && <span data-registry-demo>{`(+ демо вне реестра: ${demoCount})`}</span>}
            <span data-registry-source>{sourceLabel}</span>
            {buildTag && <span data-registry-build>{`сборка: ${buildTag}`}</span>}
            {/* SHA КОММИТА из CI (@LM 8121390b): имя бандла минификатор меняет, а sha деплоймента — нет;
                поэтому «на сайте то, что мы думаем» доказывается парой «бандл + sha». */}
            {import.meta.env.VITE_BUILD_SHA && (
              <span data-registry-sha>{`sha: ${String(import.meta.env.VITE_BUILD_SHA).slice(0, 7)}`}</span>
            )}
            {live && <span>Запись: доступность определяет шлюз (пробный POST)</span>}
          </div>
        )}
      </Section>

      {settingsOpen && <RegistrySettings onClose={() => { setSettingsOpen(false); reload(); }} showToast={showToast} />}
    </div>
  );
}
