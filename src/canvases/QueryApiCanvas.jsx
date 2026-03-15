import { Section, Input, DynTable } from "../components";

export default function QueryApiCanvas({ data, setData }) {
  const set = (key) => (val) => setData({ ...data, [key]: val });

  return (
    <div className="grid grid-cols-3 gap-3">
      {/* Header */}
      <Section title="Контекст и версия" color="amber">
        <div className="flex gap-2">
          <Input
            value={data.contextName}
            onChange={set("contextName")}
            placeholder="Имя контекста"
            className="flex-1"
          />
          <Input value={data.version} onChange={set("version")} placeholder="v" className="w-16" />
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
    </div>
  );
}
