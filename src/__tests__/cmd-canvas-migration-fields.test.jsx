import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import CommandApiCanvas from "../canvases/CommandApiCanvas.jsx";
import { initCmd } from "../lib/schema.js";
import { detailToCmdState } from "../lib/cmd-api.js";

/**
 * FE-023: поля шестого SHA стали РЕДАКТИРУЕМЫМИ (канон 3-command-api §«uriName» разрешает правку при
 * Start/Revise). Прежняя проверка FE-022 (read-only отображение) заменена: теперь проверяем, что поле
 * вводится, что предпросмотр маршрута строится по РЕАЛЬНЫМ endpoints и что причина отсутствия эндпоинтов
 * доступна только при пустых endpoints.
 */
const DOC = {
  commandApiId: "c1", designId: "d1", contextName: "Apple Health", apiVersion: "1.0.0", version: 2, status: "Published",
  endpoints: [{ method: "POST", uri: "/api/v1/apple-health/import", command: "Import", requestDto: "ImportRequest", state: "New" }],
  busEvents: [], requestDtos: [], responseDto: '{ "ok": "bool" }',
  uriName: "apple-health",
  noEndpointsReason: null,
};
const html = (data) => renderToStaticMarkup(<CommandApiCanvas data={data} setData={() => {}} />);

describe("FE-023: Command-канвас — правка uriName/noEndpointsReason", () => {
  it("uriName редактируем и предзаполнен значением из сервиса", () => {
    const out = html(detailToCmdState(DOC));
    expect(out).toContain('value="apple-health"');
  });

  it("предпросмотр маршрута строится по РЕАЛЬНЫМ endpoints (slug подставлен, хвост сохранён)", () => {
    const out = html(detailToCmdState(DOC));
    expect(out).toContain('data-field="route-preview"');
    expect(out).toContain("/api/v1/apple-health/import");
  });

  it("при непустых endpoints причина отсутствия СКРЫТА (противоречие не предлагается)", () => {
    const out = html(detailToCmdState(DOC));
    expect(out).toContain('data-field="noEndpointsReason-hidden"');
    expect(out).not.toContain("причина отсутствия эндпоинтов (noEndpointsReason)");
  });

  it("при пустых endpoints причина ДОСТУПНА и подставляется из сервиса (оболочки)", () => {
    const out = html(detailToCmdState({ ...DOC, endpoints: [], noEndpointsReason: "read-only: команд записи нет" }));
    expect(out).toContain("причина отсутствия эндпоинтов (noEndpointsReason)");
    expect(out).toContain("read-only: команд записи нет");
    expect(out).not.toContain('data-field="noEndpointsReason-hidden"');
  });

  it("невалидный slug показывает объяснение в форме", () => {
    const out = html(detailToCmdState({ ...DOC, uriName: "Bad Slug!" }));
    expect(out).toContain('data-field="uriName-error"');
  });

  it("НЕГАТИВНЫЙ КОНТРОЛЬ: у пустого документа нет ошибки slug и нет скрытия причины", () => {
    const out = html(initCmd());
    expect(out).not.toContain('data-field="uriName-error"');
    expect(out).toContain("причина отсутствия эндпоинтов (noEndpointsReason)");
  });
});
