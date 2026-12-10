import { useEffect, useState } from "react";
import { isLiveMode, probeWriteSupport } from "../lib/registry-api";
import { describeCommandError } from "../lib/commands-api";

/**
 * Панель действий канваса (FE-001 этап 1, пять команд 3-command-api.md). Дизайн вкладок не меняется.
 * Write недоступен, пока включён read-only preview (live-режим FE-007: на шлюзе только GET).
 * `publishBlockers` (FE-010, опц.): функция → string[] причин, почему Publish сейчас невозможен;
 * если непусто — кнопка Publish объясняет недостающее вместо отправки (сервер ответил бы 400).
 * `saveBlockers` (FE-015, опц.): гейт ДО отправки для НЕВАЛИДНОЙ структуры (необъявленный DTO, поле из
 * чужой MV, неверная пагинация, неизвестный endpoint) — сервис отвечает на такое `400` уже в Draft.
 * ПУСТУЮ структуру Draft принимает (`Start 200`), её ловит `publishBlockers` перед Publish.
 */
export default function CanvasActions({ bc, onSave, onPublish, onRevise, onDeprecate, showToast, publishBlockers = null, saveBlockers = null, docLabel = "Канвас", extra = null }) {
  const [busy, setBusy] = useState(null);
  const [reason, setReason] = useState("");
  const live = isLiveMode();
  // writeSupport: null — проверяем, true — шлюз принимает POST, false — только чтение
  const [writeSupport, setWriteSupport] = useState(live ? null : false);
  useEffect(() => {
    if (!live) return undefined;
    let alive = true;
    probeWriteSupport().then((ok) => { if (alive) setWriteSupport(ok); });
    return () => { alive = false; };
  }, [live]);
  const readOnly = live ? writeSupport !== true : false; // до ответа шлюза — блокируем (безопасно)
  const status = bc._apiStatus || (bc._apiId ? "Draft" : null);
  const canPublish = status === "Draft" && bc._apiId;
  const canRevise = status === "Published";
  const canDeprecate = status === "Draft" || status === "Published";
  const blockers = publishBlockers ? publishBlockers(bc) : [];
  const saveBlockerList = saveBlockers ? saveBlockers(bc) : [];

  const run = async (kind, fn) => {
    setBusy(kind);
    try {
      await fn();
    } catch (e) {
      showToast(`${kind === "save" ? "Сохранение" : kind}: ${describeCommandError(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const runSave = async () => {
    if (saveBlockerList.length) {
      showToast(`Сохранение невозможно: ${saveBlockerList[0]}${saveBlockerList.length > 1 ? ` (ещё ${saveBlockerList.length - 1})` : ""}`);
      return;
    }
    await run("save", onSave);
  };

  const runPublish = async () => {
    if (blockers.length) {
      showToast(`Публикация невозможна: ${blockers[0]}${blockers.length > 1 ? ` (ещё ${blockers.length - 1})` : ""}`);
      return;
    }
    await run("publish", onPublish);
  };

  const btn = "px-3 py-1.5 text-xs rounded-md font-medium transition-colors disabled:opacity-40 disabled:cursor-not-allowed";

  return (
    <div className="mb-3 border border-slate-200 rounded-lg bg-slate-50 px-3 py-2 flex flex-wrap items-center gap-2">
      <span className="text-xs text-slate-500">
        {bc._apiId ? (
          <>на сервере: <span className="font-mono">{String(bc._apiId).slice(0, 8)}…</span> · v{bc._apiVersion} · {status}</>
        ) : (
          <>{docLabel} не сохранён на сервере</>
        )}
        {bc._apiResult === "WithWarnings" && bc._apiReasons?.length > 0 && (
          <span className="ml-2 text-amber-700" title={bc._apiReasons.join("; ")}>⚠ {bc._apiReasons.length}</span>
        )}
      </span>
      <span className="flex-1" />
      {extra}
      {readOnly && (
        <span className="px-2 py-0.5 rounded bg-sky-100 text-sky-800 text-xs font-medium" title={writeSupport === null ? "Проверяю доступность записи на шлюзе (пробным POST)" : "Шлюз принимает только GET — запись недоступна"}>
          {writeSupport === null ? "проверяю запись…" : "read-only: шлюз принимает только GET"}
        </span>
      )}
      <button
        className={`${btn} bg-indigo-600 hover:bg-indigo-500 text-white`}
        disabled={readOnly || busy !== null}
        onClick={runSave}
        title={saveBlockerList.length ? saveBlockerList.join("\n") : "Сохранить черновик"}
        data-blockers={saveBlockerList.length}
      >
        {busy === "save" ? "Сохранение…" : bc._apiId ? "Сохранить черновик" : "Создать на сервере"}
        {saveBlockerList.length ? ` ⚠ ${saveBlockerList.length}` : ""}
      </button>
      <button className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`} title={blockers.length ? blockers.join("\n") : "Опубликовать"} disabled={readOnly || !canPublish || busy !== null} onClick={runPublish}>
        Опубликовать{blockers.length ? ` ⚠ ${blockers.length}` : ""}
      </button>
      <button className={`${btn} bg-slate-200 hover:bg-slate-300 text-slate-800`} disabled={readOnly || !canRevise || busy !== null} onClick={() => run("revise", onRevise)}>
        Вернуть в черновик
      </button>
      <input
        className="border border-slate-300 rounded-md px-2 py-1 text-xs w-44 disabled:bg-slate-100"
        placeholder="Причина устаревания"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        disabled={readOnly || !canDeprecate}
      />
      <button className={`${btn} bg-slate-600 hover:bg-slate-500 text-white`} disabled={readOnly || !canDeprecate || busy !== null || !reason.trim()} onClick={() => run("deprecate", () => onDeprecate(reason.trim()))}>
        Устареть
      </button>
    </div>
  );
}
