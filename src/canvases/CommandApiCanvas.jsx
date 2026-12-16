import { Section, Input, TextArea, DynTable } from "../components";
import { uriNameError, previewRoutes } from "../lib/cmd-api";

export default function CommandApiCanvas({ data, setData, fixedVersion = false }) {
  const set = (key) => (val) => setData({ ...data, [key]: val });
  // FE-023: причина отсутствия эндпоинтов имеет смысл только когда эндпоинтов нет
  const hasEndpoints = (data.endpoints ?? []).some((e) => String(e?.uri ?? "").trim() || String(e?.command ?? "").trim());

  return (
    <div className="grid grid-cols-3 gap-3">
      {/* Header row */}
      <Section title="Контекст и версия" color="amber">
        {/*
          ДЕФЕКТ (найден 2026-12-13 при визуальной проверке отображения uriName): Input компонент содержит
          жёсткий `w-full`, поэтому на нём `w-16` не работает — поле версии занимало всю строку (356px),
          а поле имени с `flex-1` сжималось до 18px (min-content). Значение в нём БЫЛО, но прочитать/править
          его было нельзя. Лечение — обёртки с явной шириной: имя забирает остаток, версия фиксирована.
        */}
        <div className="flex gap-2">
          <div className="flex-1 min-w-0">
            <Input
              data-live-field="contextName"
              value={data.contextName}
              onChange={set("contextName")}
              placeholder="Имя контекста"
            />
          </div>
          <div className="w-16 shrink-0">
            <Input value={data.version} onChange={set("version")} placeholder="v" aria-label="Версия API"
              readOnly={fixedVersion} title={fixedVersion ? "Версия API неизменна. Для другой версии создайте документ." : undefined} />
          </div>
        </div>
        {/*
          FE-023: поля шестого SHA стали РЕДАКТИРУЕМЫМИ (канон 3-command-api §«uriName» разрешает правку при
          Start/Revise). uriName — slug, выведенный из реального маршрута; показываем предпросмотр итогового
          маршрута по реальным endpoints, чтобы правка не была «вслепую». noEndpointsReason доступен ТОЛЬКО
          когда эндпоинтов нет: иначе поле скрыто (объявление отсутствия при наличии эндпоинтов — противоречие).
        */}
        <div className="mt-2 space-y-1">
          <label className="block text-xs text-slate-500" htmlFor="cmd-uri-name">slug маршрута (uriName)</label>
          <div className="w-56">
            <Input
              id="cmd-uri-name"
              data-field="uriName-input"
              value={data.uriName ?? ""}
              onChange={set("uriName")}
              placeholder="необязательно, напр. apple-health"
            />
          </div>
          {uriNameError(data.uriName) && (
            <div className="text-xs text-rose-600" data-field="uriName-error">{uriNameError(data.uriName)}</div>
          )}
          <div className="text-xs text-slate-500" data-field="route-preview">
            маршрут: {previewRoutes(data).join(" · ")}
          </div>
          {hasEndpoints ? (
            <div className="text-xs text-slate-400" data-field="noEndpointsReason-hidden">
              причина отсутствия эндпоинтов не нужна: эндпоинты объявлены
            </div>
          ) : (
            <div className="space-y-1">
              <label className="block text-xs text-slate-500" htmlFor="cmd-no-endpoints">причина отсутствия эндпоинтов (noEndpointsReason)</label>
              <TextArea
                id="cmd-no-endpoints"
                data-field="noEndpointsReason-input"
                value={data.noEndpointsReason ?? ""}
                onChange={set("noEndpointsReason")}
                rows={2}
                placeholder="напр. read-only: команд записи нет"
              />
            </div>
          )}
        </div>
      </Section>
      <Section title="Response DTO (единый для всех команд)" color="slate" span={2} hint="HTTP 200/400/404">
        <TextArea value={data.responseDto} onChange={set("responseDto")} rows={4} />
      </Section>

      {/* Endpoints */}
      <Section title="HTTP-эндпоинты" color="teal" span={3} hint="POST /api/v{N}/{context}[/{id}/{action}]">
        <DynTable
          columns={[
            {
              key: "method",
              label: "Метод",
              type: "select",
              // Контракт Command API (3-command-api §4, §8.2): только POST; PUT/DELETE не предлагаются как канон
              options: ["POST"],
              width: "70px",
            },
            { key: "uri", label: "URI", placeholder: "/api/v1/ctx" },
            { key: "command", label: "Команда агрегата", placeholder: "MethodName" },
            { key: "requestDto", label: "Request DTO", placeholder: "DtoName" },
            { key: "state", label: "Состояние", placeholder: "New / Active" },
          ]}
          rows={data.endpoints}
          setRows={set("endpoints")}
          addLabel="+ Эндпоинт"
        />
      </Section>

      {/* Bus events */}
      <Section title="Входящие события из шины" color="emerald" span={3} hint="Команды от других сервисов">
        <DynTable
          columns={[
            { key: "event", label: "Событие", placeholder: "ExternalEvent" },
            { key: "command", label: "Команда агрегата", placeholder: "MethodName" },
            { key: "source", label: "Источник", placeholder: "Другой сервис" },
          ]}
          rows={data.busEvents}
          setRows={set("busEvents")}
          addLabel="+ Событие"
        />
      </Section>

      {/* Request DTOs */}
      <Section
        title="Request DTO"
        color="indigo"
        span={3}
        hint="Из входных Value Objects команды. Плоская структура, camelCase"
      >
        <DynTable
          columns={[
            { key: "name", label: "DTO Name", placeholder: "RequestName" },
            { key: "fields", label: "Поля (JSON-like)", placeholder: '{ "field": "type" }' },
            {
              key: "voCorrelation",
              label: "Корреляция с VO",
              placeholder: "Root.UserId, Message.Text",
            },
          ]}
          rows={data.requestDtos}
          setRows={set("requestDtos")}
          addLabel="+ Request DTO"
        />
      </Section>
    </div>
  );
}
