import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import CommandApiCanvas from "../canvases/CommandApiCanvas.jsx";
import { initCmd } from "../lib/schema.js";
import { detailToCmdState } from "../lib/cmd-api.js";

/**
 * После миграции @AR (12 Published Command) документы несут uriName и noEndpointsReason.
 * Форма не редактирует эти поля, но ОБЯЗАНА их ПОКАЗЫВАТЬ: иначе результат миграции невидим в интерфейсе.
 * Сохранение при этом их не теряет — отдельно закрыто в cmd-preserved-fields.test.js.
 * Рендер — renderToStaticMarkup (в проекте нет @testing-library/react; тот же приём, что cards-section.test.jsx).
 */
const DOC = {
  commandApiId: "c1", designId: "d1", contextName: "Apple Health", apiVersion: "1.0.0", version: 2, status: "Published",
  endpoints: [{ method: "POST", uri: "/api/v1/apple-health", command: "Import", requestDto: "ImportRequest", state: "New" }],
  busEvents: [], requestDtos: [], responseDto: '{ "ok": "bool" }',
  uriName: "apple-health",
  noEndpointsReason: null,
};
const html = (data) => renderToStaticMarkup(<CommandApiCanvas data={data} setData={() => {}} />);

describe("CommandApiCanvas: поля миграции видны в интерфейсе", () => {
  it("uriName показывается как маршрут публикации (read-only)", () => {
    const out = html(detailToCmdState(DOC));
    expect(out).toContain('data-field="uriName-readonly"');
    expect(out).toContain("apple-health");
  });

  it("noEndpointsReason показывается, когда задан (пустые оболочки)", () => {
    const out = html(detailToCmdState({ ...DOC, noEndpointsReason: "read-only: команд записи нет" }));
    expect(out).toContain('data-field="noEndpointsReason-readonly"');
    expect(out).toContain("read-only: команд записи нет");
  });

  it("НЕГАТИВНЫЙ КОНТРОЛЬ: без полей миграции лишних строк нет (интерфейс не засоряется)", () => {
    const empty = initCmd();
    const out = html(empty);
    expect(out).not.toContain('data-field="uriName-readonly"');
    expect(out).not.toContain('data-field="noEndpointsReason-readonly"');
  });
});
