/**
 * Command API → Markdown
 * @param {import('../schema').CmdState} s
 * @returns {string}
 */
export function cmdToMd(s) {
  const ctx = s.contextName || "{Context}";
  let md = `# Command API: ${ctx} v${s.version}\n\n`;

  md += `## HTTP-эндпоинты\n\n`;
  md += `| # | Метод | URI | Команда агрегата | Request DTO | Состояние |\n`;
  md += `|---|-------|-----|-----------------|-------------|----------|\n`;
  s.endpoints.forEach((r, i) => {
    md += `| ${i + 1} | ${r.method} | ${r.uri} | ${r.command} | ${r.requestDto} | ${r.state} |\n`;
  });

  md += `\n## Входящие события из шины\n\n`;
  md += `| # | Событие | Команда агрегата | Источник |\n`;
  md += `|---|---------|-----------------|----------|\n`;
  s.busEvents.forEach((r, i) => {
    md += `| ${i + 1} | ${r.event} | ${r.command} | ${r.source} |\n`;
  });

  md += `\n## Request DTO\n`;
  s.requestDtos.forEach((r) => {
    md += `\n### ${r.name}\n\`\`\`json\n${r.fields}\n\`\`\`\nКорреляция с VO: ${r.voCorrelation}\n`;
  });

  md += `\n## Response DTO\n\`\`\`json\n${ctx}OperationResponse\n${s.responseDto}\n\`\`\`\n`;

  return md;
}
