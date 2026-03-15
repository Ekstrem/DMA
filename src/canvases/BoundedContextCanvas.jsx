import { Section, Input, TextArea, Radio, DynTable, DynList } from "../components";

const INTEGRATION_TYPES = [
  "SharedKernel",
  "Partners",
  "ClientSuppliers",
  "Conformist",
  "AntiCorruptionLayer",
  "OpenHostService",
  "PublishedLanguage",
  "SeparateWays",
];

export default function BoundedContextCanvas({ data, setData }) {
  const set = (key) => (val) => setData({ ...data, [key]: val });

  return (
    <div className="grid grid-cols-3 gap-3">
      {/* Row 1 */}
      <Section title="1. Имя контекста" color="amber">
        <Input value={data.name} onChange={set("name")} placeholder="Название контекста" />
      </Section>
      <Section title="2. Назначение" color="amber" span={2} hint="Зачем существует этот контекст">
        <TextArea
          value={data.purpose}
          onChange={set("purpose")}
          placeholder="Одно предложение: зачем этот контекст существует"
        />
      </Section>

      {/* Row 2 */}
      <Section title="3. Стратегическая классификация" color="indigo">
        <Radio
          name="classification"
          value={data.classification}
          onChange={set("classification")}
          options={[
            { value: "core", label: "Core Domain" },
            { value: "supporting", label: "Supporting" },
            { value: "generic", label: "Generic" },
          ]}
        />
      </Section>
      <Section title="4. Роль домена" color="indigo">
        <Radio
          name="role"
          value={data.role}
          onChange={set("role")}
          options={[
            { value: "execution", label: "Execution" },
            { value: "gateway", label: "Gateway" },
            { value: "analysis", label: "Analysis" },
          ]}
        />
      </Section>
      <Section title="7. Ubiquitous Language" color="violet" hint="Ключевые термины">
        <DynTable
          columns={[
            { key: "term", label: "Термин", placeholder: "Термин" },
            { key: "definition", label: "Определение", placeholder: "Определение" },
          ]}
          rows={data.language}
          setRows={set("language")}
        />
      </Section>

      {/* Row 3 — flow: inbound → decisions → outbound */}
      <Section title="5. Inbound" color="teal" hint="Кто вызывает этот контекст">
        <DynTable
          columns={[
            { key: "who", label: "Кто", placeholder: "UI / сервис" },
            { key: "what", label: "Что", placeholder: "Команда" },
            { key: "format", label: "Формат", placeholder: "HTTP / Message" },
          ]}
          rows={data.inbound}
          setRows={set("inbound")}
        />
      </Section>
      <Section title="8. Бизнес-решения" color="orange" hint="Бизнес-правила">
        <DynList items={data.decisions} setItems={set("decisions")} placeholder="Бизнес-правило" />
      </Section>
      <Section title="6. Outbound" color="emerald" hint="Что порождает контекст">
        <DynTable
          columns={[
            { key: "whom", label: "Кому", placeholder: "Сервис" },
            { key: "what", label: "Что", placeholder: "Событие" },
            { key: "format", label: "Формат", placeholder: "Event Bus" },
          ]}
          rows={data.outbound}
          setRows={set("outbound")}
        />
      </Section>

      {/* Row 4 */}
      <Section title="9. Предположения" color="slate">
        <DynList
          items={data.assumptions}
          setItems={set("assumptions")}
          placeholder="Предположение"
        />
      </Section>
      <Section title="10. Зависимости / интеграции" color="rose" span={2}>
        <DynTable
          columns={[
            { key: "context", label: "Контекст", placeholder: "Другой контекст" },
            { key: "type", label: "Тип интеграции", type: "select", options: INTEGRATION_TYPES },
          ]}
          rows={data.dependencies}
          setRows={set("dependencies")}
        />
      </Section>
    </div>
  );
}
