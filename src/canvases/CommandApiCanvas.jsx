import { Section, Input, TextArea, DynTable } from "../components";

export default function CommandApiCanvas({ data, setData }) {
  const set = (key) => (val) => setData({ ...data, [key]: val });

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
              value={data.contextName}
              onChange={set("contextName")}
              placeholder="Имя контекста"
            />
          </div>
          <div className="w-16 shrink-0">
            <Input value={data.version} onChange={set("version")} placeholder="v" />
          </div>
        </div>
        {/*
          Шестой SHA (@MRD ee13e55) добавил к Command два поля, которые сервис отдаёт, но форма не редактирует:
          uriName (маршрут публикации) и noEndpointsReason (почему у документа нет эндпоинтов). После миграции
          @AR 12 контекстов Published несут эти поля — без отображения они невидимы в интерфейсе. Показываем
          только ЧТЕНИЕ: правка uriName — отдельная задача по контракту @AR; Save переносит поля без потерь
          (PR #63: _preserved «явное → сохранённое → не отправлять»).
        */}
        {data._preserved?.uriName && (
          <div className="mt-1 text-xs text-slate-500" data-field="uriName-readonly">
            маршрут публикации: <span className="font-mono text-slate-700">/api/v1/…/{String(data._preserved.uriName)}</span>
          </div>
        )}
        {data._preserved?.noEndpointsReason && (
          <div className="mt-1 text-xs text-amber-700" data-field="noEndpointsReason-readonly">
            без эндпоинтов: {String(data._preserved.noEndpointsReason)}
          </div>
        )}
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
