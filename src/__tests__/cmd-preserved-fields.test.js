import { describe, it, expect } from "vitest";
import { cmdStateToDocument, detailToCmdState } from "../lib/cmd-api.js";

/**
 * РИСК, найденный ДО миграции @AR (2026-12-13): после миграции Command-документы несут uriName,
 * noEndpointsReason и документный sourceFields. Форма Command их не редактирует — и до этой правки
 * cmdStateToDocument их НЕ отправляла, а detailToCmdState не читала. Значит сохранение из UI стёрло бы
 * данные миграции (сервис применяет присланный документ). Тот же класс, что «затирание sourceFields» в BCC.
 *
 * Граница: здесь проверяется ПЕРЕНОС (чтение → отправка без потерь), а не применение сервером —
 * применение доказывает прибор check:uri-name-diff после фикса @MRD.
 */
const DOC = {
  commandApiId: "c1", designId: "d1", contextName: "Apple Health", apiVersion: "1.0.0", version: 3, status: "Published",
  endpoints: [{ method: "POST", uri: "/api/v1/apple-health", command: "Import", requestDto: "ImportRequest", state: "New" }],
  busEvents: [], requestDtos: [{ name: "ImportRequest", fields: [], sourceFields: "a: int" }],
  sourceResponseDto: '{ "ok": "bool" }',
  uriName: "apple-health",
  noEndpointsReason: null,
  sourceFields: { "migration.sourceRef": "XDiary/03-ddd/BC-AppleHealthGateway", project: "XDiary" },
};

describe("Command: новые поля шестого SHA переносятся, а не теряются", () => {
  it("detailToCmdState читает uriName/noEndpointsReason/документный sourceFields", () => {
    const st = detailToCmdState(DOC);
    expect(st._preserved).toEqual({
      uriName: "apple-health",
      noEndpointsReason: null,
      sourceFields: DOC.sourceFields,
    });
  });

  it("ГЛАВНОЕ: roundtrip форма → документ сохраняет uriName и sourceFields (иначе UI сотрёт миграцию)", () => {
    const doc = cmdStateToDocument(detailToCmdState(DOC));
    expect(doc.uriName).toBe("apple-health");
    expect(doc.sourceFields).toEqual(DOC.sourceFields);
    expect(doc.contextName).toBe("Apple Health");
  });

  it("noEndpointsReason переносится, когда задан (пустые оболочки)", () => {
    const st = detailToCmdState({ ...DOC, noEndpointsReason: "read-only: команд записи нет" });
    expect(cmdStateToDocument(st).noEndpointsReason).toBe("read-only: команд записи нет");
  });

  it("НЕГАТИВНЫЙ КОНТРОЛЬ: чистый документ без новых полей — ничего лишнего не отправляем", () => {
    const doc = cmdStateToDocument(detailToCmdState({ ...DOC, uriName: undefined, noEndpointsReason: undefined, sourceFields: undefined }));
    expect("uriName" in doc).toBe(false);
    expect("noEndpointsReason" in doc).toBe(false);
    expect("sourceFields" in doc).toBe(false);
  });

  it("явное значение формы приоритетнее сохранённого (когда поле появится в UI)", () => {
    const st = detailToCmdState(DOC);
    st.uriName = "new-slug";
    expect(cmdStateToDocument(st).uriName).toBe("new-slug");
  });
});
