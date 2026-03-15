/**
 * Trigger a browser download of a Markdown string as a .md file.
 * @param {string} filename
 * @param {string} content
 */
export function downloadMd(filename, content) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
