/**
 * Aggregate Design Canvas → Markdown
 * @param {import('../schema').AggState} s
 * @returns {string}
 */
export function aggToMd(s) {
  let md = `# Aggregate Design Canvas: ${s.name || "{Aggregate}"}\n\n`;

  md += `## 1. Name (Имя)\n`;
  md += `- Имя: ${s.name}\n`;
  md += `- Создаётся когда: ${s.createdWhen}\n`;
  md += `- Завершается когда: ${s.endsWhen}\n\n`;

  md += `## 2. Description (Описание)\n`;
  md += `${s.description}\n\nValue Objects:\n`;
  s.valueObjects.forEach((v) => {
    const prefix = v.isRoot === "Да" || v.isRoot === true ? "Root " : "";
    md += `- **${prefix}(${v.name})**: ${v.props}\n`;
  });

  md += `\n## 3. State Transitions (Переходы состояний)\n`;
  s.transitions.forEach((t) => (md += `${t.from} → [${t.command}] → ${t.to}\n`));

  md += `\n## 4. Enforced Invariants (Обязательные инварианты)\n`;
  s.invariants.forEach((r) => (md += `- ${r.text}\n`));

  md += `\n## 5. Corrective Policies (Компенсирующие действия)\n`;
  s.policies.forEach((r) => (md += `- ${r.text}\n`));

  md += `\n## 6. Handled Commands (Обрабатываемые команды)\n`;
  md += `| Команда | Входные VO | Описание |\n|---|---|---|\n`;
  s.commands.forEach((r) => (md += `| ${r.name} | ${r.inputVo} | ${r.description} |\n`));

  md += `\n## 7. Created Events (Порождаемые события)\n`;
  md += `| Событие | Изменённые VO | Когда порождается |\n|---|---|---|\n`;
  s.events.forEach((r) => (md += `| ${r.name} | ${r.changedVo} | ${r.when} |\n`));

  md += `\n## 8. Throughput (Пропускная способность)\n`;
  md += `- Ожидаемая частота команд: ${s.tps}\n`;
  md += `- Конкурентность: ${s.concurrency}\n`;
  md += `- Один клиент — один агрегат: ${s.onePerClient}\n`;

  md += `\n## 9. Size (Размер)\n`;
  md += `- Ожидаемое количество событий за жизнь: ${s.eventsPerLife}\n`;
  md += `- Время жизни агрегата: ${s.lifetime}\n`;
  md += `- Необходимость снапшотов: ${s.snapshots}\n`;

  return md;
}
