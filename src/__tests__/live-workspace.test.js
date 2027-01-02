import { describe, expect, it, vi } from "vitest";
import { afterWrite, newSlot, readWorkspace, reloadSlot, slotFor } from "../lib/live-workspace";
import { LiveReadError } from "../lib/live-dma-reader";

const id = (n) => `feb00000-0000-4000-8000-00000000000${n}`;
const ref = { id: id(1), designId: id(2), project: "DTF" };
const root = { ...ref, name: "Context", sourceFields: { project: ref.project }, status: "Draft", revision: 1 };
const agg = (n) => ({ name: "Item", aggregateDesignId: id(n), designId: id(n + 1), aggregateKey: `key-${n}`,
  status: "Published", revision: 1, sourceFields: { project: ref.project, producerServiceDesignId: ref.designId } });
const signal = () => new globalThis.AbortController().signal;

describe("live workspace", () => {
  it("keeps independent success, incomplete search, missing data and access errors distinct", async () => {
    const slots = {};
    const reader = { exact: vi.fn().mockResolvedValue(root), related: vi.fn(async (kind, parent, options) => {
      expect(parent).toBe(root);
      if (kind === "cmd") throw new LiveReadError("Нет доступа", 403);
      if (kind === "adc") { options.onIncomplete(); return [agg(3)]; }
      if (kind === "qry") throw new LiveReadError("Связь с контекстом не подтверждена");
      return [];
    }) };
    await readWorkspace(reader, ref, signal(), (kind, slot) => { slots[kind] = slot; });
    expect(slots.bcc.original).toBe(root);
    expect(slots.adc).toMatchObject({ phase: "ready", incomplete: true, original: agg(3) });
    expect(slots.mv).toMatchObject({ phase: "absent", docs: [] });
    expect(slots.cmd).toMatchObject({ phase: "error", error: { status: 403 } });
    expect(slots.qry.phase).toBe("error");
    expect(slots.qry.form).toBeUndefined();
  });

  it("never selects the first document or a similarly named one", () => {
    const docs = [agg(3), agg(5)];
    expect(slotFor("adc", docs)).toEqual({ phase: "choose", docs });
    expect(() => slotFor("adc", docs, id(8))).toThrow("не найден");
    const second = slotFor("adc", docs, id(5));
    expect(second.form._aggregateKey).toBe("key-5");
    const saved = { ...docs[1], revision: 2, name: "Updated" };
    const slot = afterWrite("adc", { ...second, dirty: true }, saved);
    expect(slot.original).toBe(saved);
    expect(slot.form.name).toBe("Updated");
    expect(slot.docs).toEqual([docs[0], saved]);
    expect(slot.dirty).toBeFalsy();
    const created = newSlot("adc", root, docs);
    expect(created.original).toBeNull();
    expect(created.form._designId).not.toBe(root.designId);
    expect(afterWrite("adc", created, agg(7)).docs).toHaveLength(3);
  });

  it("reloads only the selected aggregate, keeping its position and incomplete-list warning", async () => {
    const docs = [agg(3), agg(5)];
    const slot = { ...slotFor("adc", docs, id(3)), dirty: true, locked: true, incomplete: true };
    const next = { ...docs[0], revision: 2, description: "Updated" };
    const reader = { exact: vi.fn().mockResolvedValue(next), related: vi.fn() };
    const abort = signal();
    const result = await reloadSlot(reader, "adc", slot, root, abort);
    expect(reader.exact).toHaveBeenCalledWith("adc", { id: id(3), designId: id(4), project: "DTF" }, { signal: abort });
    expect(reader.related).not.toHaveBeenCalled();
    expect(result.docs).toEqual([next, docs[1]]);
    expect(result.original).toBe(next);
    expect(result.form.description).toBe("Updated");
    expect(result.incomplete).toBe(true);
    expect(result.dirty || result.locked).toBeFalsy();
    expect(slot.original.revision).toBe(1);
  });

  it.each(["adc", "mv"])("rejects changed ownership on %s refresh instead of substituting a sibling", async kind => {
    const original = { ...agg(3), materializedViewId: id(3) };
    const detail = { ...original, sourceFields: { project: "DTF", producerServiceDesignId: id(7) } };
    const reader = { exact: vi.fn().mockResolvedValue(detail), related: vi.fn() };
    await expect(reloadSlot(reader, kind, { original }, root, signal())).rejects.toThrow("больше не связан");
    expect(reader.related).not.toHaveBeenCalled();
  });

  it("retries a failed search without picking the first match", async () => {
    const reader = { exact: vi.fn(), related: vi.fn().mockResolvedValue([agg(3), agg(5)]) };
    const result = await reloadSlot(reader, "adc", { phase: "error" }, root, signal());
    expect(result.phase).toBe("choose");
    expect(result.original).toBeUndefined();
    expect(reader.exact).not.toHaveBeenCalled();
  });

  it("never falls back to another document on 404 or a cancelled exact refresh", async () => {
    const slot = slotFor("adc", [agg(3), agg(5)], id(5));
    const controller = new globalThis.AbortController();
    const reader = { related: vi.fn(), exact: vi.fn().mockRejectedValueOnce(new LiveReadError("Нет документа", 404))
      .mockImplementationOnce(async () => { controller.abort(); return agg(5); }) };
    await expect(reloadSlot(reader, "adc", slot, root, signal())).rejects.toMatchObject({ status: 404 });
    await expect(reloadSlot(reader, "adc", slot, root, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(reader.related).not.toHaveBeenCalled();
  });

  it.each(["cmd", "qry"])("retains the exact %s version during a conflict retry", async kind => {
    const original = { [`${kind === "cmd" ? "command" : "query"}ApiId`]: id(1),
      designId: id(2), contextName: "Standalone", apiVersion: "1.1.1", sourceFields: { project: ref.project } };
    const reader = { exact: vi.fn().mockResolvedValue(original) };
    const abort = signal();
    const slot = await reloadSlot(reader, kind, slotFor(kind, [original]), null, abort);
    expect(reader.exact).toHaveBeenCalledWith(kind, { ...ref, apiVersion: "1.1.1" }, { signal: abort });
    expect(slot.original).toBe(original);
  });

  it.each(["cmd", "qry"])("opens standalone %s strictly by its version without a BCC", async (kind) => {
    const exact = vi.fn().mockResolvedValue({ [`${kind === "cmd" ? "command" : "query"}ApiId`]: id(1),
      designId: id(2), contextName: "Standalone", apiVersion: "1.1.1", sourceFields: { project: ref.project } });
    const related = vi.fn();
    const update = vi.fn();
    const identity = { ...ref, kind, apiVersion: "1.1.1" };
    const abort = signal();
    await readWorkspace({ exact, related }, identity, abort, update);
    expect(exact).toHaveBeenCalledWith(kind, identity, { signal: abort });
    expect(related).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledWith(kind, expect.objectContaining({ phase: "ready" }));
  });

  it("uses the verified post-write readback once, then re-reads only the children", async () => {
    const reader = { exact: vi.fn(), related: vi.fn().mockResolvedValue([]) };
    const update = vi.fn();
    await readWorkspace(reader, ref, signal(), update, root);
    expect(reader.exact).not.toHaveBeenCalled();
    expect(reader.related).toHaveBeenCalledTimes(4);
    expect(update.mock.calls[0][1].original).toBe(root);
  });

  it("does not start any child reads if the root is forbidden", async () => {
    const reader = { exact: vi.fn().mockRejectedValue(new LiveReadError("Нет доступа", 403)), related: vi.fn() };
    const update = vi.fn();
    await readWorkspace(reader, ref, signal(), update);
    expect(reader.related).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledOnce();
    expect(update).toHaveBeenCalledWith("bcc", expect.objectContaining({ phase: "error" }));
  });

  it.each(["root", "children"])("ignores delayed %s success and error after changing context", async (stage) => {
    const controller = new globalThis.AbortController();
    const update = vi.fn();
    const reader = {
      exact: async () => { if (stage === "root") controller.abort(); return root; },
      related: async (kind) => { controller.abort(); if (kind === "adc") return [agg(3)]; throw new Error("late"); },
    };
    await readWorkspace(reader, ref, controller.signal, update);
    expect(update.mock.calls.map(([kind]) => kind)).toEqual(stage === "root" ? [] : ["bcc"]);
  });
});
