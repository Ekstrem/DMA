import { Section, Input, TextArea, DynTable, DynList } from "../components";

export default function AggregateCanvas({ data, setData }) {
  const set = (key) => (val) => setData({ ...data, [key]: val });

  return (
    <div className="grid grid-cols-3 gap-3">
      {/* Row 1 */}
      <Section title="1. Name" color="amber">
        <div className="space-y-1.5">
          <Input value={data.name} onChange={set("name")} placeholder="Имя агрегата" />
          <Input
            value={data.createdWhen}
            onChange={set("createdWhen")}
            placeholder="Создаётся когда..."
          />
          <Input
            value={data.endsWhen}
            onChange={set("endsWhen")}
            placeholder="Завершается когда..."
          />
        </div>
      </Section>
      <Section title="2. Description & Value Objects" color="amber" span={2} hint="Данные агрегата">
        <TextArea
          value={data.description}
          onChange={set("description")}
          placeholder="Назначение и границы агрегата"
          rows={2}
        />
        <div className="mt-2">
          <DynTable
            columns={[
              { key: "name", label: "VO Name", placeholder: "Имя" },
              { key: "props", label: "Свойства", placeholder: "prop1, prop2" },
              {
                key: "isRoot",
                label: "Root?",
                type: "select",
                options: ["Да", "Нет"],
                width: "60px",
              },
            ]}
            rows={data.valueObjects}
            setRows={set("valueObjects")}
            addLabel="+ Value Object"
          />
        </div>
      </Section>

      {/* Row 2 */}
      <Section title="3. State Transitions" color="indigo" hint="Переходы состояний">
        <DynTable
          columns={[
            { key: "from", label: "Из", placeholder: "State A" },
            { key: "command", label: "Команда", placeholder: "[Command]" },
            { key: "to", label: "В", placeholder: "State B" },
          ]}
          rows={data.transitions}
          setRows={set("transitions")}
        />
      </Section>
      <Section title="4. Enforced Invariants" color="rose" hint="Обязательные инварианты">
        <DynList
          items={data.invariants}
          setItems={set("invariants")}
          placeholder="Инвариант"
        />
      </Section>
      <Section title="5. Corrective Policies" color="orange" hint="Компенсирующие действия">
        <DynList
          items={data.policies}
          setItems={set("policies")}
          placeholder="Если X, то Y"
        />
      </Section>

      {/* Row 3 */}
      <Section
        title="6. Handled Commands"
        color="teal"
        span={2}
        hint="Обрабатываемые команды → вход для Command API"
      >
        <DynTable
          columns={[
            { key: "name", label: "Команда", placeholder: "CommandName" },
            { key: "inputVo", label: "Входные VO", placeholder: "Root, Message" },
            { key: "description", label: "Описание", placeholder: "Что делает" },
          ]}
          rows={data.commands}
          setRows={set("commands")}
          addLabel="+ Команда"
        />
      </Section>
      <Section title="8. Throughput" color="slate">
        <div className="space-y-1.5">
          <Input value={data.tps} onChange={set("tps")} placeholder="N tps" />
          <Input
            value={data.concurrency}
            onChange={set("concurrency")}
            placeholder="Конкурентность"
          />
          <Input
            value={data.onePerClient}
            onChange={set("onePerClient")}
            placeholder="1 клиент = 1 агрегат?"
          />
        </div>
      </Section>

      {/* Row 4 */}
      <Section
        title="7. Created Events"
        color="emerald"
        span={2}
        hint="Порождаемые события → вход для Materialized Views"
      >
        <DynTable
          columns={[
            { key: "name", label: "Событие", placeholder: "EventName" },
            { key: "changedVo", label: "Изменённые VO", placeholder: "Root, Message" },
            { key: "when", label: "Когда", placeholder: "После CommandName" },
          ]}
          rows={data.events}
          setRows={set("events")}
          addLabel="+ Событие"
        />
      </Section>
      <Section title="9. Size" color="slate">
        <div className="space-y-1.5">
          <Input
            value={data.eventsPerLife}
            onChange={set("eventsPerLife")}
            placeholder="Событий за жизнь"
          />
          <Input value={data.lifetime} onChange={set("lifetime")} placeholder="Время жизни" />
          <Input
            value={data.snapshots}
            onChange={set("snapshots")}
            placeholder="Снапшоты: Да/Нет"
          />
        </div>
      </Section>
    </div>
  );
}
