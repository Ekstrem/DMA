import { describe, it, expect } from "vitest";
import { uriNameError, previewRoutes, commandPublishBlockers, cmdStateToDocument, detailToCmdState } from "../lib/cmd-api.js";
import { initCmd } from "../lib/schema.js";

/**
 * FE-023 (канон 3-command-api §«uriName», вердикт @AR a428ce87):
 * (1) slug: ^[a-z0-9][a-z0-9-]{0,59}$ — невалидный не отправляется;
 * (2) предпросмотр маршрута по реальным endpoints;
 * (3) publishBlockers: endpoints пуст И причины нет → Publish заблокирован; причина есть → разблокирован;
 * (4) сохранение переносит оба поля.
 * Граница: совпадение предпросмотра с требованием СЕРВИСА проверяется живым Publish после шестого SHA @MRD.
 */
describe("FE-023: валидация uriName (slug)", () => {
  it("корректные slug проходят", () => {
    for (const v of ["a", "apple-health", "x1", "a".repeat(60)]) expect(uriNameError(v)).toBe("");
  });
  it("некорректные — отклоняются с объяснением", () => {
    for (const v of ["-lead", "Apple", "with_underscore", "space here", "a".repeat(61), "кириллица"]) {
      expect(uriNameError(v)).not.toBe("");
    }
  });
  it("пусто допустимо: сервис выведет маршрут из contextName", () => {
    expect(uriNameError("")).toBe("");
    expect(uriNameError(null)).toBe("");
  });
});

describe("FE-023: предпросмотр маршрута", () => {
  it("по реальным endpoints: подставляет slug и сохраняет хвост", () => {
    const r = previewRoutes({ contextName: "Apple Health", uriName: "apple-health", version: "1.0.0", endpoints: [{ uri: "/api/v1/apple-health/import" }, { uri: "/api/v1/apple-health/sync" }] });
    expect(r).toEqual(["/api/v1/apple-health/import", "/api/v1/apple-health/sync"]);
  });
  it("без slug — выводит из contextName; версия берётся из документа", () => {
    const r = previewRoutes({ contextName: "Daily Metrics", uriName: "", version: "2.0.0", endpoints: [] });
    expect(r).toEqual(["/api/v2/daily-metrics"]);
  });
  it("НЕГАТИВНЫЙ КОНТРОЛЬ: пустой документ даёт заглушку, а не выдуманный маршрут", () => {
    expect(previewRoutes(initCmd())).toEqual(["/api/v1/<context>"]);
  });
});

describe("FE-023: publishBlockers — «эндпоинт ИЛИ причина»", () => {
  const base = { ...initCmd(), contextName: "Partners", version: "1.0.0", endpoints: [], noEndpointsReason: "" };

  it("НЕГАТИВНЫЙ КОНТРОЛЬ: endpoints пуст и причины нет → Publish заблокирован с объяснением", () => {
    const b = commandPublishBlockers(base);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatch(/нет ни одного эндпоинта/i);
  });

  it("причина введена → блокера нет (пустота объявлена намеренно)", () => {
    expect(commandPublishBlockers({ ...base, noEndpointsReason: "read-only: команд записи нет" })).toEqual([]);
  });

  it("есть эндпоинт → блокера нет даже без причины", () => {
    expect(commandPublishBlockers({ ...base, endpoints: [{ uri: "/api/v1/partners", command: "Register" }] })).toEqual([]);
  });

  it("слишком короткая причина не принимается как объявление", () => {
    const b = commandPublishBlockers({ ...base, noEndpointsReason: "нет" });
    expect(b.some((x) => /слишком короткая/i.test(x))).toBe(true);
  });

  it("невалидный slug блокирует публикацию (не уходит в сервис)", () => {
    const b = commandPublishBlockers({ ...base, endpoints: [{ uri: "/api/v1/x", command: "C" }], uriName: "Bad Slug" });
    expect(b.some((x) => /uriName невалиден/i.test(x))).toBe(true);
  });
});

describe("FE-023: сохранение переносит оба поля", () => {
  it("roundtrip: форма → документ сохраняет uriName и noEndpointsReason", () => {
    const st = detailToCmdState({ commandApiId: "c1", designId: "d1", contextName: "Partners", apiVersion: "1.0.0", version: 2, status: "Draft", endpoints: [], busEvents: [], requestDtos: [], responseDto: "{}", uriName: "partners", noEndpointsReason: "read-only: команд записи нет" });
    const doc = cmdStateToDocument(st);
    expect(doc.uriName).toBe("partners");
    expect(doc.noEndpointsReason).toBe("read-only: команд записи нет");
  });

  it("НЕГАТИВНЫЙ КОНТРОЛЬ: пустые значения не отправляются вовсе", () => {
    const doc = cmdStateToDocument(initCmd());
    expect("uriName" in doc).toBe(false);
    expect("noEndpointsReason" in doc).toBe(false);
  });
});
