import { useState } from "react";
import { getSettings, setSettings } from "../lib/registry-api";

/**
 * Настройки подключения к preview-стенду BCC через Gravitee (FE-007).
 * Base URL — публичный, включает контекстный путь шлюза (например https://host/api/v1/bounded-contexts).
 * Ключ API — секрет: хранится только в localStorage браузера, не в репозитории и не в чате.
 */
export default function RegistrySettings({ onClose, showToast }) {
  const current = getSettings();
  const [baseUrl, setBaseUrl] = useState(current.baseUrl);
  const [apiKey, setApiKey] = useState(current.apiKey);

  const save = () => {
    setSettings({ baseUrl, apiKey });
    showToast("Настройки реестра сохранены");
    onClose();
  };

  const clearKey = () => {
    setSettings({ apiKey: "" });
    showToast("Ключ удалён — демо-режим");
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-20 bg-black/40" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-[520px]" onClick={(e) => e.stopPropagation()}>
        <div className="px-4 py-3 bg-amber-500 text-white rounded-t-xl flex items-center justify-between">
          <span className="font-semibold text-sm">Подключение к реестру BCC (preview)</span>
          <button onClick={onClose} className="text-white/80 hover:text-white text-lg">&times;</button>
        </div>
        <div className="p-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Base URL реестра (полный, до /api/v1/bounded-contexts)</label>
            <input
              className="w-full border border-slate-300 rounded-md px-3 py-1.5 text-sm font-mono focus:ring-2 focus:ring-amber-400 focus:outline-none"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://…/api/v1/bounded-contexts"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">API-ключ (заголовок X-Gravitee-Api-Key)</label>
            <input
              type="password"
              autoComplete="off"
              className="w-full border border-slate-300 rounded-md px-3 py-1.5 text-sm font-mono focus:ring-2 focus:ring-amber-400 focus:outline-none"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="ключ"
            />
            <div className="text-xs text-slate-400 mt-1">Хранится только в этом браузере (localStorage). Не публикуйте ключ.</div>
          </div>
          <div className="flex gap-2">
            <button onClick={save} className="flex-1 px-4 py-2 text-sm rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-900 font-medium">
              Сохранить
            </button>
            {current.apiKey && (
              <button onClick={clearKey} className="px-4 py-2 text-sm rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700">
                Удалить ключ
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
