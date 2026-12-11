import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { bcStateToDocument } from "../lib/commands-api.js";
import { detailToBcState } from "../lib/registry-api.js";
import { initBC } from "../lib/schema.js";

/**
 * @AR f968b48b: «до правки UI @FE имеет тот же дефект при правке sourceFields» (SaveDraft — NOOP при
 * неизменном canonical, правки sourceFields молча отбрасываются — дефект сервиса, шестой SHA п.4).
 * Вопрос к клиенту: МОЖЕТ ЛИ он вообще править sourceFields? Если не может — дефект в UI не проявляется.
 */
const DOC = {
  id: "c1", designId: "d1", name: "Board", purpose: "p", classification: "Core", role: "Execution", status: "Published", version: 2,
  inbound: [], outbound: [], language: [], decisions: [], assumptions: [], relationships: [],
  sourceFields: { project: "Chat", sourceRef: "Chat/03-ddd/BC-Board" }, updatedAt: "2026-12-11T10:00:00Z",
};

describe("BCC sourceFields: правит ли их клиент (ответ на f968b48b)", () => {
  it("ФАКТ: при чтении документа _sourceFields НЕ попадает в форму", () => {
    const st = detailToBcState(DOC);
    expect("_sourceFields" in st).toBe(false);
    expect(st._sourceFields).toBeUndefined();
  });

  it("ФАКТ: sourceFields не отправляются ни при загрузке документа, ни из пустой формы", () => {
    expect("sourceFields" in bcStateToDocument(detailToBcState(DOC))).toBe(false);
    expect("sourceFields" in bcStateToDocument(initBC())).toBe(false);
  });

  it("ГРАНИЦА: клиент НЕ МОЖЕТ править project/subdomain/sourceFields — полей нет в форме; дефект noop-Save в UI не проявляется", () => {
    const src = readFileSync(new URL("../canvases/BoundedContextCanvas.jsx", import.meta.url), "utf8");
    expect(src).not.toMatch(/_sourceFields|"project"|"subdomain"|set\("project"|set\("subdomain"/);
  });

  it("ПОТЕНЦИАЛ: если _sourceFields задать — уйдут как есть (неизменными), т.е. существующее поведение — перенос, не правка", () => {
    const bc = initBC();
    bc._sourceFields = { project: "DTF" };
    expect(bcStateToDocument(bc).sourceFields).toEqual({ project: "DTF" });
  });
});
