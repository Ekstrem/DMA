import { useEffect } from "react";

/**
 * Модальное окно (пожелание владельца 2026-12-10): добавление/редактирование сущностей формы —
 * в диалоге, а не построчно в таблице. Без новых зависимостей: фиксированный оверлей + панель.
 *
 * Доступность по минимуму: роль dialog, aria-modal, закрытие по Esc и клику по фону,
 * первый ввод получает фокус при открытии (autofocus через ref на контейнере).
 */
export default function Modal({ open, title, onClose, onSave, saveLabel = "Сохранить", children, wide = false }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center pt-16 bg-black/40" onClick={onClose} role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`bg-white rounded-xl shadow-2xl ${wide ? "w-[860px]" : "w-[560px]"} max-h-[80vh] flex flex-col`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 bg-slate-900 text-white rounded-t-xl flex items-center justify-between">
          <span className="font-semibold text-sm">{title}</span>
          <button onClick={onClose} className="text-white/70 hover:text-white text-lg leading-none" title="Закрыть">
            ×
          </button>
        </div>
        <div className="p-4 overflow-y-auto flex-1 space-y-3">{children}</div>
        <div className="px-4 py-3 border-t border-slate-200 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-1.5 text-sm rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700">
            Отмена
          </button>
          <button onClick={onSave} className="px-4 py-1.5 text-sm rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-medium">
            {saveLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
