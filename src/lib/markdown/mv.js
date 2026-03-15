/**
 * Materialized Views → Markdown
 * @param {import('../schema').MVState} s
 * @returns {string}
 */
export function mvToMd(s) {
  const ctx = s.contextName || "{Context}";
  let md = `# Materialized Views: ${ctx}\n\n`;

  md += `## Обзор проекций\n\n`;
  md += `| # | Таблица | Тип | Обслуживает Query API | Read Model класс |\n`;
  md += `|---|---------|-----|-----------------------|-----------------|\n`;
  s.views.forEach((v, i) => {
    md += `| ${i + 1} | ${v.tableName} | ${v.type} | ${v.queryApi} | ${v.readModelClass} |\n`;
  });

  s.views.forEach((v, i) => {
    md += `\n---\n\n## ${i + 1}. ${v.tableName}\n\n`;
    md += `**Схема:** read_model\n`;
    md += `**Read Model:** ${v.readModelClass}\n`;

    md += `\n### Колонки\n\n`;
    md += `| Колонка | Тип | Источник (событие → поле) | Query API DTO |\n`;
    md += `|---------|-----|--------------------------|---------------|\n`;
    v.columns.forEach((c) => {
      md += `| ${c.column} | ${c.dbType} | ${c.source} | ${c.queryDto} |\n`;
    });

    md += `\n### Проекционные правила\n\n`;
    md += `| Доменное событие | Действие | Затронутые колонки |\n`;
    md += `|-----------------|---------|--------------------|\n`;
    v.projections.forEach((p) => {
      md += `| ${p.event} | ${p.action} | ${p.affected} |\n`;
    });

    md += `\n### Индексы\n`;
    v.indexes.forEach((idx) => (md += `- ${idx.text}\n`));
  });

  return md;
}
