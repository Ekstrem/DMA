import { Section } from "../components";
import {
  PROFILES,
  LANGUAGES,
  EVENT_STORES,
  READ_STORES,
  BROKERS,
  PROFILE_INDEX,
  applyProfile,
  isCustomCombination,
  configPreview,
  profileCaption,
} from "../lib/deployment-profile";

/* ── Каркасные кубы в стиле презентации (тонкие линии, тёмный фон) ───────────────────────────── */

const CUBE = "#8b9cb0";
const ON = "#ffffff";

function cube(x, y, s, color = CUBE, dash = false) {
  const h = s * 0.866, w = s;
  const pts = [
    [x, y - h], [x + w, y - h / 2], [x + w, y + h / 2], [x, y + h], [x - w, y + h / 2], [x - w, y - h / 2],
  ].map((p) => p.join(",")).join(" ");
  const d = dash ? ' stroke-dasharray="5 5"' : "";
  return `<polygon points="${pts}" fill="none" stroke="${color}" stroke-width="1.5"${d}/>` +
    `<line x1="${x}" y1="${y - h}" x2="${x}" y2="${y}" stroke="${color}" stroke-width="1.1" opacity=".5"/>` +
    `<line x1="${x}" y1="${y}" x2="${x - w}" y2="${y + h / 2}" stroke="${color}" stroke-width="1.1" opacity=".5"/>` +
    `<line x1="${x}" y1="${y}" x2="${x + w}" y2="${y + h / 2}" stroke="${color}" stroke-width="1.1" opacity=".5"/>`;
}

function ring(x, y, color) {
  return `<rect x="${x - 6}" y="${y - 6}" width="12" height="12" rx="3" fill="none" stroke="${color}" stroke-width="1.8"/>` +
    `<rect x="${x - 2.5}" y="${y - 2.5}" width="5" height="5" rx="1" fill="${color}" opacity=".9"/>`;
}

function connector(x1, y1, x2, y2, color) {
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="1.8" opacity=".9"/>`;
}

/** Композиция кубов профиля в локальном окне (ox, oy — центр). */
function scene(kind, ox, oy, s, color = CUBE) {
  const X = (dx) => ox + dx, Y = (dy) => oy + dy;
  if (kind === "single") return cube(X(0), Y(0), s, color) + cube(X(0), Y(0), s, color, true);
  if (kind === "budget") {
    return cube(X(0), Y(0), s, color) +
      `<line x1="${X(0)}" y1="${Y(-s * 0.86)}" x2="${X(0)}" y2="${Y(s * 0.86)}" stroke="${color}" stroke-width="1.1" stroke-dasharray="6 6" opacity=".9"/>`;
  }
  if (kind === "cqrs") {
    const dx = s * 1.75;
    return cube(X(-dx), Y(0), s, color) + cube(X(dx), Y(0), s, color) +
      connector(X(-dx + s * 0.95), Y(0), X(dx - s * 0.95), Y(0), "#4ade80") +
      ring(X(-dx + s * 1.02), Y(0), "#4ade80") + ring(X(dx - s * 1.02), Y(0), "#4ade80");
  }
  const l = -s * 2.3, m = -s * 0.1, r = s * 2.45;
  return cube(X(l), Y(8), s * 0.92, color) + cube(X(m), Y(-s * 0.55), s * 0.92, color) + cube(X(r), Y(-s * 0.9), s * 0.92, color) +
    connector(X(l + s * 0.9), Y(6), X(m - s * 0.85), Y(-s * 0.48), "#60a5fa") +
    ring(X(l + s * 0.98), Y(6), "#60a5fa") +
    connector(X(m + s * 0.85), Y(-s * 0.55), X(r - s * 0.85), Y(-s * 0.86), "#4ade80") +
    ring(X(m + s * 0.95), Y(-s * 0.52), "#4ade80") +
    ring(X(r - s * 0.95), Y(-s * 0.88), "#fb923c");
}

const HERO_W = 1320;
const HERO_H = 300;
const SLOTS = [180, 500, 830, 1145];

function HeroScene({ active }) {
  const parts = [];
  parts.push(`<line x1="30" y1="${HERO_H - 34}" x2="${HERO_W - 16}" y2="${HERO_H - 34}" stroke="#5a6b80" stroke-width="1.3"/>`);
  SLOTS.forEach((x) => parts.push(`<line x1="${x}" y1="${HERO_H - 40}" x2="${x}" y2="${HERO_H - 28}" stroke="#5a6b80" stroke-width="1.3"/>`));
  for (let i = 1; i < SLOTS.length; i++) {
    const x = (SLOTS[i - 1] + SLOTS[i]) / 2;
    parts.push(`<polyline points="${x - 5},${HERO_H - 39} ${x + 3},${HERO_H - 34} ${x - 5},${HERO_H - 29}" fill="none" stroke="#5a6b80" stroke-width="1.3"/>`);
  }
  parts.push(`<polyline points="${HERO_W - 24},${HERO_H - 39} ${HERO_W - 16},${HERO_H - 34} ${HERO_W - 24},${HERO_H - 29}" fill="none" stroke="#5a6b80" stroke-width="1.3"/>`);
  PROFILES.forEach((p, i) => {
    const on = i === active;
    if (on) parts.push(`<circle cx="${SLOTS[i]}" cy="128" r="100" fill="none" stroke="#6366f1" stroke-width="1" opacity=".45"/>`);
    parts.push(`<g opacity="${on ? 1 : 0.45}">${scene(p.id, SLOTS[i], 135, 42, on ? ON : CUBE)}</g>`);
  });
  return <svg viewBox={`0 0 ${HERO_W} ${HERO_H}`} className="w-full h-auto" dangerouslySetInnerHTML={{ __html: parts.join("") }} />;
}

/* ── Вкладка ───────────────────────────────────────────────────────────────────────────────────── */

export default function DeploymentProfileCanvas({ data, setData }) {
  const set = (key) => (val) => setData({ ...data, [key]: val });
  const activeIndex = PROFILE_INDEX[data.profile] ?? 0;
  const active = PROFILES[activeIndex];
  const custom = isCustomCombination(data);

  const selectProfile = (i) => setData(applyProfile(data, PROFILES[i].id));

  return (
    <div className="space-y-4">
      {/* Шапка вкладки */}
      <div className="flex items-center gap-2">
        <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 text-xs font-semibold">вкладка 6</span>
        <div>
          <h2 className="text-lg font-semibold text-slate-800">Профиль развёртывания</h2>
          <div className="text-xs text-slate-500">
            Эволюция без переписывания кода: один документ дизайна — четыре профиля; профиль задаёт роли процессов и
            инфраструктуру, а не язык
          </div>
        </div>
      </div>

      {/* Слайд: профили на оси + ползунок НА оси */}
      <div className="rounded-xl bg-gradient-to-b from-slate-800 to-slate-900 p-5 text-slate-100">
        <div className="flex items-baseline justify-between">
          <div>
            <div className="text-lg font-semibold">4 профиля развёртывания</div>
            <div className="text-xs text-slate-400">Эволюция без переписывания кода</div>
          </div>
          <div className="text-xs text-slate-400" data-profile-hint>{profileCaption(data.profile)}</div>
        </div>
        <div className="h-px bg-slate-600/60 my-3 w-1/2" />

        <HeroScene active={activeIndex} />

        {/* Ползунок стоит НА оси: дорожка = ось, заливка показывает пройденный рост нагрузки.
            Подписи профилей — в сетке из четырёх колонок (не absolute), иначе крайние обрезаются.
            Имя активного профиля едет в пузырьке вместе с ползунком — движение видно явно (@EX 2026-12-14). */}
        <div className="relative mt-2 h-14 select-none" data-slider-axis>
          <div className="absolute left-0 right-0 top-7 h-[3px] rounded bg-slate-600/70" />
          <div
            className="absolute left-0 top-7 h-[3px] rounded bg-indigo-400 transition-all duration-300"
            style={{ width: `${(activeIndex / (PROFILES.length - 1)) * 100}%` }}
          />
          {PROFILES.map((p, i) => (
            <span
              key={`dot-${p.id}`}
              className={`absolute top-[21px] block w-2.5 h-2.5 -translate-x-1/2 rounded-full transition-colors ${
                i <= activeIndex ? "bg-indigo-300" : "bg-slate-500"
              }`}
              style={{ left: `${(i / (PROFILES.length - 1)) * 100}%` }}
            />
          ))}
          {/* пузырёк с именем профиля — движется вместе с ползунком */}
          <div
            className="absolute -translate-x-1/2 transition-all duration-300 text-[11px] font-semibold text-white bg-indigo-500/90 rounded px-2 py-0.5 whitespace-nowrap"
            style={{ left: `${(activeIndex / (PROFILES.length - 1)) * 100}%`, top: "-2px" }}
            data-profile-bubble
          >
            {active.name}
          </div>
          <input
            type="range"
            min={0}
            max={PROFILES.length - 1}
            step={1}
            value={activeIndex}
            onChange={(e) => selectProfile(Number(e.target.value))}
            aria-label="Профиль развёртывания"
            data-profile-slider
            className="absolute left-0 top-[14px] w-full h-8 appearance-none bg-transparent cursor-pointer
                       [&::-webkit-slider-runnable-track]:h-[3px] [&::-webkit-slider-runnable-track]:bg-transparent
                       [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:h-5
                       [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-white
                       [&::-webkit-slider-thumb]:border-[3px] [&::-webkit-slider-thumb]:border-indigo-400
                       [&::-webkit-slider-thumb]:shadow-[0_0_0_5px_rgba(99,102,241,.28)]"
          />
        </div>
        <div className="grid grid-cols-4 gap-2">
          {PROFILES.map((p, i) => (
            <button
              key={`l-${p.id}`}
              type="button"
              onClick={() => selectProfile(i)}
              data-profile-tick={p.id}
              data-on={i === activeIndex ? "true" : "false"}
              className={`text-center bg-transparent px-1 py-0.5 rounded transition-colors ${
                i === activeIndex ? "text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <span className="block text-sm font-semibold">{p.name}</span>
              <span className="block text-[11px] leading-tight">{p.axis}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Профиль + стеки */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.35fr_1fr] gap-4">
        <Section title={`Профиль: ${active.name}`} color="indigo" hint={active.axis}>
          <div className="grid grid-cols-[240px_1fr] gap-4 items-start">
            {/* Картинка профиля С НАЗВАНИЕМ (владелец 2026-12-14) */}
            <figure className="m-0 rounded-lg bg-gradient-to-b from-slate-800 to-slate-900 p-2" data-profile-picture>
              <svg viewBox="0 0 240 190" className="w-full h-auto" dangerouslySetInnerHTML={{ __html: scene(active.id, 120, 100, 40, "#e2e8f0") }} />
              <figcaption className="text-center text-xs text-slate-300 pt-1 pb-0.5" data-profile-picture-caption>
                {active.name} · {active.processes === 1 ? "1 процесс" : `${active.processes} процесса`}
              </figcaption>
            </figure>
            <dl className="grid grid-cols-[170px_1fr] gap-y-1.5 gap-x-3 text-sm m-0">
              <dt className="text-slate-500">Деплойменты</dt>
              <dd className="m-0 font-medium">{active.processes} × роль {active.roles.join(", ")}</dd>
              <dt className="text-slate-500">K8s overlay</dt>
              <dd className="m-0 font-medium">{active.overlay}</dd>
              <dt className="text-slate-500">Ресурсы</dt>
              <dd className="m-0 font-medium">{active.resources}</dd>
              <dt className="text-slate-500">Когда выбирать</dt>
              <dd className="m-0">{active.when}</dd>
            </dl>
          </div>
        </Section>

        <Section title="Стек" color="indigo" hint="профиль не зависит от стека">
          <div className="grid grid-cols-1 gap-3 text-sm">
            <label className="grid grid-cols-[1fr_auto] items-center gap-2">
              <span className="text-slate-600">Язык</span>
              <select data-stack="language" className="border border-slate-300 rounded px-2 py-1" value={data.language} onChange={(e) => set("language")(e.target.value)}>
                {LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
            </label>
            <label className="grid grid-cols-[1fr_auto] items-center gap-2">
              <span className="text-slate-600">Агрегаты и события</span>
              <select data-stack="eventStore" className="border border-slate-300 rounded px-2 py-1" value={data.eventStore} onChange={(e) => set("eventStore")(e.target.value)}>
                {EVENT_STORES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label className="grid grid-cols-[1fr_auto] items-center gap-2">
              <span className="text-slate-600">Материализованные представления</span>
              <select data-stack="readStore" className="border border-slate-300 rounded px-2 py-1" value={data.readStore} onChange={(e) => set("readStore")(e.target.value)}>
                {READ_STORES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
            <label className="grid grid-cols-[1fr_auto] items-center gap-2">
              <span className="text-slate-600">Брокер событий</span>
              <select data-stack="broker" className="border border-slate-300 rounded px-2 py-1" value={data.broker} onChange={(e) => set("broker")(e.target.value)}>
                {BROKERS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </label>
          </div>
          {custom && (
            <div className="mt-3 text-xs px-2 py-1.5 rounded bg-amber-50 text-amber-800 border-l-2 border-amber-400" data-profile-custom>
              Нестандартная комбинация: стеки отличаются от умолчаний профиля «{active.name}». Это допустимо — профиль задаёт
              роли процессов, стеки выбираются отдельно.
            </div>
          )}
        </Section>
      </div>

      <Section title="Что получится на выходе" color="indigo" hint="те же ключи, что в навыке edm-net">
        <pre data-profile-config className="m-0 bg-slate-900 text-slate-200 rounded-lg p-3 text-xs leading-relaxed overflow-auto">
{configPreview(data).map((l) => (l.startsWith("#") ? `# ${l.slice(1).trim()}` : l)).join("\n")}
        </pre>
      </Section>
    </div>
  );
}
