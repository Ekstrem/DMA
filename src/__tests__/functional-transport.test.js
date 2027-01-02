import { describe, expect, it, vi } from "vitest";
import { functionalConfig, functionalTransport } from "../../scripts/functional/policy.mjs";
import { collection, createLiveDmaReader, httpsOrigin } from "../lib/live-dma-reader";
import { createLiveDmaWriter } from "../lib/live-dma-writer";

const origin = "http://127.0.0.1:4201";
const site = `${origin}/DMA/`;
const sha = "e".repeat(40);
const id = "11111111-2222-4333-8444-555555555555";
const config = functionalConfig(origin, sha, { bcc: id });
const base = `${origin}${collection("bcc")}`;
const save = `${base}/${id}/draft`;
const post = { method: "POST", body: "{}" };

describe("dtf-test functional browser entry (not an auth test)", () => {
  it.each([undefined, "", "http://localhost:5000", "http://127.0.0.1", "https://127.0.0.1:443", "http://127.0.0.1:0",
    "http://127.0.0.1:99999", "https://example.test:5000", "http://user@127.0.0.1:4201", `${origin}/`, `${origin}/DMA/`,
    `${origin}?role=writer`, `${origin}#x`, "http://127.0.0.1.evil.invalid:4201"])("does not build for %s", value => {
    expect(() => functionalConfig(value, sha)).toThrow();
  });
  it("requires exact build provenance, page address and approved kinds", () => {
    for (const invalid of [undefined, "local", "0".repeat(40), sha.slice(0, 7)]) expect(() => functionalConfig(origin, invalid)).toThrow();
    for (const drafts of [null, [], { bcc: "*" }, { other: id }, { bcc: [id] }, { bcc: id.replace(/[1-9]/g, "0") }]) {
      expect(() => functionalConfig(origin, sha, drafts)).toThrow();
    }
    for (const href of [origin, `${site}?write=1`, `${site}#x`, site.replace("4201", "4202"), site.replace("http:", "https:")]) {
      expect(() => functionalTransport(config, href)).toThrow();
    }
    const secure = origin.replace("http:", "https:");
    expect(functionalTransport(functionalConfig(secure, sha), `${secure}/DMA/`).origin).toBe(secure);
  });
  it("does not relax normal HTTPS or session checks even when the functional settings exist", async () => {
    const request = vi.fn();
    const options = { ...config, apiOrigin: origin, request, canWrite: true, getAccessToken: () => "marker" };
    expect(httpsOrigin(origin)).toBeNull();
    const reader = createLiveDmaReader(options);
    await expect(reader.listBcc()).rejects.toThrow("HTTPS");
    await expect(createLiveDmaWriter({ ...options, reader }).execute()).rejects.toThrow("HTTPS");
    await expect(createLiveDmaReader({ apiOrigin: "https://127.0.0.1:4201", request }).listBcc()).rejects.toMatchObject({ status: 401 });
    expect(request).not.toHaveBeenCalled();
  });
  it.each(["bcc", "adc", "cmd", "qry", "mv"])("passes %s list, exact read and approved Save through unchanged", kind => {
    const passthrough = Symbol("fetch result");
    const send = vi.fn(() => passthrough);
    const client = functionalTransport(functionalConfig(origin, sha, { [kind]: id }), site, send);
    const path = `${origin}${collection(kind)}`;
    const signal = new globalThis.AbortController().signal;
    const body = JSON.stringify({ expectedRevision: 7, expectedSourceFieldsHash: "a".repeat(64) });
    expect(client.authorize()).toEqual({});
    for (const url of [`${path}?page=1&pageSize=50&q=some%20text`, `${path}/${id}`]) {
      expect(client.request(url, { method: "GET", signal })).toBe(passthrough);
      expect(send).toHaveBeenLastCalledWith(url, expect.objectContaining({ method: "GET", headers: { Accept: "application/json" }, signal }));
    }
    expect(client.request(`${path}/${id}/draft`, { ...post, signal, body, headers: { Authorization: "not-forwarded" } })).toBe(passthrough);
    expect(send).toHaveBeenLastCalledWith(`${path}/${id}/draft`, {
      method: "POST", signal, body, headers: { Accept: "application/json", "Content-Type": "application/json" },
      credentials: "omit", mode: "same-origin", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    });
    expect(send).toHaveBeenCalledTimes(3);
  });
  it("rejects all writes by default and every other target or mutation even in a write build", () => {
    const send = vi.fn();
    const readOnly = functionalTransport(functionalConfig(origin, sha), site, send);
    expect(() => readOnly.request(save, post)).toThrow();
    const client = functionalTransport(config, site, send);
    for (const url of [base, save.replace(id, id.replace("1", "a")), save.replace("bounded-contexts", "query-apis"),
      `${save}?retry=1`, save.replace("draft", "publish"), save.replace("draft", "revise"), save.replace("draft", "deprecate")]) {
      expect(() => client.request(url, post)).toThrow();
    }
    for (const url of [base.replace("4201", "4202"), `${base}/../../other`, `${base}?url=other`, `${origin}/api/v1/other`, save]) {
      expect(() => client.request(url, { method: "GET" })).toThrow();
    }
    expect(() => client.request(save, { ...post, method: "DELETE" })).toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});
