/**
 * Query API → Markdown
 * @param {import('../schema').QueryState} s
 * @returns {string}
 */
export function queryToMd(s) {
  const ctx = s.contextName || "{Context}";
  let md = `# Query API: ${ctx} v${s.version}\n\n`;

  md += `## HTTP-эндпоинты\n\n`;
  md += `| # | Метод | URI | Описание | Response DTO | MV-источник |\n`;
  md += `|---|-------|-----|----------|-------------|-------------|\n`;
  s.endpoints.forEach((r, i) => {
    md += `| ${i + 1} | ${r.method} | ${r.uri} | ${r.description} | ${r.responseDto} | ${r.mvSource} |\n`;
  });

  md += `\n## Response DTO\n`;
  s.responseDtos.forEach((r) => {
    md += `\n### ${r.name}\n\`\`\`\n${r.fields}\n\`\`\`\n`;
  });

  md += `\n## Потребители\n\n`;
  md += `| Потребитель | Эндпоинты | Назначение |\n`;
  md += `|------------|-----------|------------|\n`;
  s.consumers.forEach((r) => {
    md += `| ${r.consumer} | ${r.endpoints} | ${r.purpose} |\n`;
  });

  return md;
}
