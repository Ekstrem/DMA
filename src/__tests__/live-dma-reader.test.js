import { describe, expect, it, vi } from "vitest";
import { createLiveDmaReader } from "../lib/live-dma-reader.js";

const apiOrigin = "https://registry.example.invalid";
const item = (n) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  designId: `d0000000-0000-4000-8000-00000000000${n}`,
  name: `Synthetic${n}`, project: "DTF", status: "Published",
});
const json = (body, status = 200) => new globalThis.Response(JSON.stringify(body), { status });
const ready = (request) => createLiveDmaReader({ apiOrigin, getAccessToken: () => "mock-user-token", request });

describe("FE-029 live reader, without snapshot or demo", () => {
  it.each([undefined, "http://registry.example.invalid", "https://registry.example.invalid/other"])("does not request unconfigured or invalid origin %s", async (url) => {
    const request = vi.fn();
    await expect(createLiveDmaReader({ apiOrigin: url, request }).listBcc()).rejects.toThrow("HTTPS-адрес");
    expect(request).not.toHaveBeenCalled();
  });

  it("fails closed without owner login", async () => {
    const request = vi.fn();
    await expect(createLiveDmaReader({ apiOrigin, request }).listBcc()).rejects.toMatchObject({ status: 401 });
    expect(request).not.toHaveBeenCalled();
  });

  it("reads all pages and exact BCC with GET only", async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(json({ page: 1, total: 2, items: [item(1)] }))
      .mockResolvedValueOnce(json({ page: 2, total: 2, items: [item(2)] }))
      .mockResolvedValueOnce(json(item(2)));
    const reader = ready(request);
    await expect(reader.listBcc({ q: "A+B" })).resolves.toEqual([item(1), item(2)]);
    await expect(reader.getBcc(item(2))).resolves.toEqual(item(2));
    expect(request.mock.calls.map(([url]) => url)).toEqual([
      `${apiOrigin}/api/v1/bounded-contexts?page=1&pageSize=50&q=A%2BB`,
      `${apiOrigin}/api/v1/bounded-contexts?page=2&pageSize=50&q=A%2BB`,
      `${apiOrigin}/api/v1/bounded-contexts/${item(2).id}`,
    ]);
    for (const [, options] of request.mock.calls) expect(options).toMatchObject({
      method: "GET", redirect: "error", cache: "no-store", credentials: "omit", headers: { Authorization: "Bearer mock-user-token" },
    });
  });

  it.each([401, 403, 404, 502])("preserves HTTP %d instead of falling back", async (status) => {
    const request = vi.fn().mockResolvedValue(json({}, status));
    await expect(ready(request).listBcc()).rejects.toMatchObject({ status });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("rejects incomplete pagination and mismatched exact detail", async () => {
    const request = vi.fn().mockResolvedValueOnce(json({ page: 1, total: 1, items: [] })).mockResolvedValueOnce(json(item(2)));
    const reader = ready(request);
    await expect(reader.listBcc()).rejects.toThrow("все страницы");
    await expect(reader.getBcc(item(1))).rejects.toThrow("другой документ");
  });

  it("does not start a request after cancellation during authentication", async () => {
    const controller = new globalThis.AbortController();
    const request = vi.fn();
    const reader = createLiveDmaReader({ apiOrigin, request, getAccessToken: async () => { controller.abort(); return "obsolete"; } });
    await expect(reader.listBcc({ signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(request).not.toHaveBeenCalled();
  });
});
