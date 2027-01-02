import { Section, Input, DynTable } from "../components";
import QueryStructureSection, { ConsumersSection } from "./QueryStructureSection";

export default function QueryApiCanvas({ data, setData, fixedVersion = false }) {
  const set = (key) => (val) => setData({ ...data, [key]: val });

  return (
    <div className="grid grid-cols-3 gap-3">
      {/* Header */}
      <Section title="Контекст и версия" color="amber">
        {/* ДЕФЕКТ 2026-12-13 (как в CommandApiCanvas): Input имеет жёсткий w-full, поэтому w-16 не работал,
            версия занимала всю строку, а имя контекста сжималось до 18px. Явные обёртки: имя — остаток, версия — 64px. */}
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
      </Section>
      <Section title="Потребители" color="orange" span={2} hint="Кто читает данные">
        <DynTable
          columns={[
            { key: "consumer", label: "Потребитель", placeholder: "UI клиента" },
            { key: "endpoints", label: "Эндпоинты", placeholder: "GET /api/v1/..." },
            { key: "purpose", label: "Назначение", placeholder: "Что ему нужно" },
          ]}
          rows={data.consumers}
          setRows={set("consumers")}
        />
      </Section>

      {/* Endpoints */}
      <Section title="HTTP-эндпоинты" color="sky" span={3} hint="GET /api/v{N}/{context}[/{id}][?filter=]">
        <DynTable
          columns={[
            { key: "method", label: "Метод", type: "select", options: ["GET"], width: "60px" },
            { key: "uri", label: "URI", placeholder: "/api/v1/ctx/{id}" },
            { key: "description", label: "Описание", placeholder: "Детали сессии" },
            { key: "responseDto", label: "Response DTO", placeholder: "DetailResponse" },
            { key: "mvSource", label: "MV-источник", placeholder: "table_name" },
          ]}
          rows={data.endpoints}
          setRows={set("endpoints")}
          addLabel="+ Эндпоинт"
        />
      </Section>

      {/* Response DTOs */}
      <Section
        title="Response DTO"
        color="indigo"
        span={3}
        hint="Поля один-к-одному с колонками Materialized View"
      >
        <DynTable
          columns={[
            { key: "name", label: "DTO Name", placeholder: "DetailResponse" },
            {
              key: "fields",
              label: "Поля (аннотированные)",
              placeholder: '"id": Guid ← MV: table.id',
            },
          ]}
          rows={data.responseDtos}
          setRows={set("responseDtos")}
          addLabel="+ Response DTO"
        />
      </Section>

      {/* FE-015: структура DTO и канонические endpoints потребителей — подтверждает человек */}
      <Section title="Структура Response DTO" color="violet" span={3} hint="Publish требует ≥1 поле с источником MV; list-DTO — items и пагинацию">
        <div className="space-y-3">
          {(data.responseDtos ?? []).map((dto, i) => (
            <QueryStructureSection
              key={dto._id ?? i}
              dto={dto}
              onChange={(next) => set("responseDtos")(data.responseDtos.map((d, idx) => (idx === i ? next : d)))}
            />
          ))}
          {(data.responseDtos ?? []).length === 0 && <div className="text-xs text-slate-400">Сначала объявите Response DTO выше.</div>}
        </div>
      </Section>

      <ConsumersSection consumers={data.consumers} setConsumers={set("consumers")} />
    </div>
  );
}
