/**
 * Bounded Context Canvas → Markdown
 * @param {import('../schema').BCState} s
 * @returns {string}
 */
export function bcToMd(s) {
  let md = `# Bounded Context Canvas: ${s.name || "{Context}"}\n\n`;
  md += `## 1. Имя\n${s.name || "—"}\n\n`;
  md += `## 2. Назначение\n${s.purpose || "—"}\n\n`;

  md += `## 3. Стратегическая классификация\n`;
  md += `- [${s.classification === "core" ? "x" : " "}] Core Domain (конкурентное преимущество)\n`;
  md += `- [${s.classification === "supporting" ? "x" : " "}] Supporting (поддержка core)\n`;
  md += `- [${s.classification === "generic" ? "x" : " "}] Generic (типовой функционал)\n\n`;

  md += `## 4. Роль домена\n`;
  md += `- [${s.role === "execution" ? "x" : " "}] Execution (исполняет бизнес-операции)\n`;
  md += `- [${s.role === "gateway" ? "x" : " "}] Gateway (интеграция с внешними системами)\n`;
  md += `- [${s.role === "analysis" ? "x" : " "}] Analysis (аналитика, отчёты)\n\n`;

  md += `## 5. Входящая коммуникация (Inbound)\n`;
  md += `| Кто вызывает | Что вызывает | Формат |\n|---|---|---|\n`;
  s.inbound.forEach((r) => (md += `| ${r.who} | ${r.what} | ${r.format} |\n`));

  md += `\n## 6. Исходящая коммуникация (Outbound)\n`;
  md += `| Кому отправляет | Что отправляет | Формат |\n|---|---|---|\n`;
  s.outbound.forEach((r) => (md += `| ${r.whom} | ${r.what} | ${r.format} |\n`));

  md += `\n## 7. Ubiquitous Language\n`;
  s.language.forEach((r) => (md += `- **${r.term}** — ${r.definition}\n`));

  md += `\n## 8. Бизнес-решения (Business Decisions)\n`;
  s.decisions.forEach((r) => (md += `- ${r.text}\n`));

  md += `\n## 9. Предположения (Assumptions)\n`;
  s.assumptions.forEach((r) => (md += `- ${r.text}\n`));

  md += `\n## 10. Зависимости / интеграции\n`;
  md += `| Контекст | Тип интеграции |\n|---|---|\n`;
  s.dependencies.forEach((r) => (md += `| ${r.context} | ${r.type} |\n`));

  return md;
}
