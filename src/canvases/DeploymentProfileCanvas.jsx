import { Section } from "../components";
import {
  PROFILES,
  LANGUAGES,
  EVENT_STORES,
  READ_STORES,
  BROKERS,
  PROFILE_INDEX,
  CUBE_CENTERS_PCT,
  applyProfile,
  isCustomCombination,
  configPreview,
  profileCaption,
  stackFieldsFor,
  readStoreRelation,
} from "../lib/deployment-profile";

/* Символы профилей — вырезаны из презентации (владелец: «символы не такие как в презе… хотел бы
   полной идентичности»). Ось, насечки и ползунок остаются управляемыми: они наложены на картинку
   в тех же координатах, где на слайде стоят центры кубов (CUBE_CENTERS_PCT). */
import heroCubes from "../assets/profiles/hero-cubes.png";
import singleImg from "../assets/profiles/single.png";
import budgetImg from "../assets/profiles/budget.png";
import cqrsImg from "../assets/profiles/cqrs.png";
import ceqrsImg from "../assets/profiles/ceqrs.png";

const PROFILE_IMAGE = { single: singleImg, budget: budgetImg, cqrs: cqrsImg, ceqrs: ceqrsImg };

/** Ось идёт от первого куба до последнего и дальше — до стрелки. */
const AXIS_FROM_PCT = CUBE_CENTERS_PCT[0] - 4;
const AXIS_TO_PCT = CUBE_CENTERS_PCT[CUBE_CENTERS_PCT.length - 1] + 4;

export default function DeploymentProfileCanvas({ data, setData }) {
  const set = (key) => (val) => setData({ ...data, [key]: val });
  const activeIndex = PROFILE_INDEX[data.profile] ?? 0;
  const active = PROFILES[activeIndex];
  const custom = isCustomCombination(data);
  const progressPct =
    ((CUBE_CENTERS_PCT[activeIndex] - CUBE_CENTERS_PCT[0]) /
      (CUBE_CENTERS_PCT[CUBE_CENTERS_PCT.length - 1] - CUBE_CENTERS_PCT[0])) *
    100;

  const selectProfile = (i) => setData(applyProfile(data, PROFILES[i].id));

  /** Ближайшая остановка по координате указателя: клик в любом месте оси ведёт к ближайшему кубу. */
  const pickByPointer = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const xPct = ((e.clientX - box.left) / box.width) * 100;
    let best = 0;
    CUBE_CENTERS_PCT.forEach((c, i) => {
      if (Math.abs(c - xPct) < Math.abs(CUBE_CENTERS_PCT[best] - xPct)) best = i;
    });
    selectProfile(best);
  };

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

      {/* Слайд: символы из презентации + ползунок на оси со стрелкой */}
      {/* фон панели = фон картинок презентации (замер: #303D46), иначе виден «шов» вокруг символов */}
      <div className="rounded-xl p-5 text-slate-100" style={{ backgroundColor: "#303D46" }} data-slide>
        <div className="flex items-baseline justify-between">
          <div>
            <div className="text-lg font-semibold">4 профиля развёртывания</div>
            <div className="text-xs text-slate-400">Эволюция без переписывания кода</div>
          </div>
          <div className="text-xs text-slate-400" data-profile-hint>{profileCaption(data.profile)}</div>
        </div>
        <div className="h-px bg-slate-600/60 my-3 w-1/2" />

        {/* символы профилей — картинка из презентации */}
        <img src={heroCubes} alt="Четыре профиля развёртывания" className="w-full select-none pointer-events-none" data-hero-cubes />

        {/* ось со стрелкой: ползунок едет по ней, насечки — под центрами кубов */}
        <div className="relative h-[104px] mt-1" data-slider-axis>
          <div
            className="absolute top-5 h-[2px] bg-slate-400/70"
            style={{ left: `${AXIS_FROM_PCT}%`, right: `${100 - AXIS_TO_PCT}%` }}
          >
            <div className="absolute left-0 top-0 h-[2px] bg-indigo-400 transition-all duration-300" style={{ width: `${progressPct}%` }} />
            <span className="absolute -right-[9px] top-1/2 -translate-y-1/2 w-0 h-0 border-y-[5px] border-y-transparent border-l-[9px] border-l-slate-300" />
            {PROFILES.map((p, i) => (
              <span
                key={`tick-${p.id}`}
                className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-[2px] h-3 ${i <= activeIndex ? "bg-indigo-300" : "bg-slate-500"}`}
                style={{ left: `${((CUBE_CENTERS_PCT[i] - AXIS_FROM_PCT) / (AXIS_TO_PCT - AXIS_FROM_PCT)) * 100}%` }}
              />
            ))}
          </div>
          {/* Ползунок: позиция привязана к ЦЕНТРАМ КУБОВ из презентации (они неравномерны), поэтому это не
              input[type=range] с линейным ходом, а управляемый thumb: клик/перетаскивание по оси + стрелки. */}
          <div
            role="slider"
            tabIndex={0}
            aria-label="Профиль развёртывания"
            aria-valuemin={0}
            aria-valuemax={PROFILES.length - 1}
            aria-valuenow={activeIndex}
            aria-valuetext={active.name}
            data-profile-slider
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              pickByPointer(e);
            }}
            onPointerMove={(e) => {
              if (e.buttons === 1) pickByPointer(e);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") selectProfile(Math.max(0, activeIndex - 1));
              if (e.key === "ArrowRight") selectProfile(Math.min(PROFILES.length - 1, activeIndex + 1));
            }}
            className="absolute inset-x-0 top-3 h-9 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60 rounded"
          >

          </div>          {/* thumb — ровно в центре линии оси: линия top-5 (20px) высотой 2px => центр 21px */}
          <span
            className="absolute top-[21px] -translate-y-1/2 -translate-x-1/2 w-5 h-5 rounded-full bg-white border-[3px] border-indigo-400 shadow-[0_0_0_5px_rgba(99,102,241,.28)] transition-all duration-300 pointer-events-none"
            style={{ left: `${CUBE_CENTERS_PCT[activeIndex]}%` }}
            data-profile-thumb
          />          {/* имя активного профиля — пузырёк над thumb */}
          <div
            className="absolute -top-3 -translate-x-1/2 transition-all duration-300 text-[11px] font-semibold text-white bg-indigo-500/90 rounded px-2 py-0.5 whitespace-nowrap"
            style={{ left: `${CUBE_CENTERS_PCT[activeIndex]}%` }}
            data-profile-bubble
          >
            {active.name}
          </div>          {PROFILES.map((p, i) => (
            <button
              key={`l-${p.id}`}
              type="button"
              onClick={() => selectProfile(i)}
              data-profile-tick={p.id}
              data-on={i === activeIndex ? "true" : "false"}
              className={`absolute top-7 text-center bg-transparent px-0 py-0 whitespace-nowrap ${
                i === activeIndex ? "text-white" : "text-slate-400 hover:text-slate-200"
              }`}
              style={{ left: `${CUBE_CENTERS_PCT[i]}%`, transform: "translateX(-50%)" }}
            >
              <span className="block text-sm font-semibold leading-tight">{p.name}</span>
              <span className="block text-[11px] leading-tight">{p.axis}</span>
            </button>
          ))}
          <div className="absolute left-0 top-0 text-[11px] text-slate-500">Рост нагрузки →</div>
        </div>
      </div>

      {/* Профиль + стеки */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.35fr_1fr] gap-4">
        <Section title={`Профиль: ${active.name}`} color="indigo" hint={active.slideTitle}>
          <div className="grid grid-cols-[260px_1fr] gap-4 items-start">
            {/* иллюстрация профиля — из презентации, с подписью слайда */}
            <figure className="m-0 rounded-lg overflow-hidden" style={{ backgroundColor: "#303D46" }} data-profile-picture>
              <img src={PROFILE_IMAGE[active.id]} alt={`Слайд профиля ${active.name}`} className="w-full h-auto block" />
              <figcaption className="text-center text-xs text-slate-300 px-1 py-1" data-profile-picture-caption>
                {active.name} · {active.slideTitle}
              </figcaption>
            </figure>
            <div>
              <dl className="grid grid-cols-[190px_1fr] gap-y-1.5 gap-x-3 text-sm m-0">
                {active.rows.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-slate-500">{k}</dt>
                    <dd className="m-0 font-medium">{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-3 px-3 py-2 rounded bg-indigo-50 border-l-2 border-indigo-400 text-sm text-slate-700" data-profile-scenario>
                <span className="font-medium text-indigo-900">Сценарий применения: </span>
                {active.scenario}
              </div>
            </div>
          </div>
        </Section>

        <Section title="Стек" color="indigo" hint="чем дальше по оси, тем больше настроек">
          <div className="grid grid-cols-1 gap-3 text-sm">
            {stackFieldsFor(active.id).map((f) => (
              <div key={f.key}>
                <label className="grid grid-cols-[1fr_auto] items-center gap-2">
                  <span className="text-slate-600">{f.label}</span>
                  {f.key === "language" && (
                    <select data-stack="language" className="border border-slate-300 rounded px-2 py-1" value={data.language} onChange={(e) => set("language")(e.target.value)}>
                      {LANGUAGES.map((l) => <option key={l} value={l}>{l}</option>)}
                    </select>
                  )}
                  {f.key === "eventStore" && (
                    <select data-stack="eventStore" className="border border-slate-300 rounded px-2 py-1" value={data.eventStore} onChange={(e) => set("eventStore")(e.target.value)}>
                      {EVENT_STORES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  )}
                  {f.key === "readStore" && (
                    <select data-stack="readStore" className="border border-slate-300 rounded px-2 py-1" value={data.readStore} onChange={(e) => set("readStore")(e.target.value)}>
                      {READ_STORES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  )}
                  {f.key === "broker" && (
                    <select data-stack="broker" className="border border-slate-300 rounded px-2 py-1" value={data.broker} onChange={(e) => set("broker")(e.target.value)}>
                      {BROKERS.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  )}
                </label>
                {f.hint && <div className="text-[11px] text-slate-400 mt-0.5">{f.hint}</div>}
              </div>
            ))}
            {/* когда отдельной БД представлений нет — показываем, откуда читаем, текстом */}
            {!stackFieldsFor(active.id).some((f) => f.key === "readStore") && (
              <div className="text-xs text-slate-500" data-read-store-note>
                Представления читаются из: <span className="font-medium text-slate-700">{readStoreRelation(data)}</span>
              </div>
            )}
            {!stackFieldsFor(active.id).some((f) => f.key === "broker") && (
              <div className="text-xs text-slate-500" data-broker-note>
                Брокер событий: <span className="font-medium text-slate-700">{active.defaults.broker}</span> — в этом профиле не настраивается
              </div>
            )}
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
