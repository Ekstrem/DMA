// Imported only by the functional entry, its build tool and tests. No API target is configurable.
import { collection } from "../../src/lib/live-dma-reader.js";

const kinds = ["bcc", "adc", "cmd", "qry", "mv"];
const idPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const validId = id => typeof id === "string" && idPattern.test(id) && /[1-9a-f]/.test(id);

export function functionalConfig(origin, sha, drafts = {}) {
  if (typeof origin !== "string" || !/^https?:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(origin) || new URL(origin).origin !== origin) {
    throw new Error("DMA_FUNCTIONAL_ORIGIN must be an exact loopback origin with a non-default port");
  }
  if (typeof sha !== "string" || !/^[a-f0-9]{40}$/.test(sha) || !/[1-9a-f]/.test(sha)) throw new Error("Expected full VITE_BUILD_SHA");
  if (!drafts || typeof drafts !== "object" || Array.isArray(drafts) || Object.getPrototypeOf(drafts) !== Object.prototype ||
    Object.entries(drafts).some(([kind, id]) => !kinds.includes(kind) || !validId(id))) {
    throw new Error("DMA_FUNCTIONAL_DRAFTS must map each permitted kind to one disposable UUID");
  }
  return { origin, sha, drafts: { ...drafts } };
}

function allowedRead(url) {
  const [, api, version, resource, id, ...rest] = url.pathname.split("/");
  if (api !== "api" || version !== "v1" || !kinds.some(kind => collection(kind) === `/api/v1/${resource}`)) return false;
  if (id !== undefined) return validId(id) && rest.length === 0 && !url.search;
  return [...url.searchParams.keys()].every(key => ["page", "pageSize", "q"].includes(key));
}

export function functionalTransport(config, href, send = globalThis.fetch) {
  const { origin, drafts } = functionalConfig(config.origin, config.sha, config.drafts);
  if (href !== `${origin}/DMA/`) throw new Error("Functional UI is restricted to its configured loopback /DMA/");
  const writes = new Set(Object.entries(drafts).map(([kind, id]) => `${origin}${collection(kind)}/${id}/draft`));
  return {
    origin,
    // No token, cookies, redirect, remote URL or simulated response. The runner owns the upstream gate.
    authorize: () => ({}),
    request(input, { method, body, signal }) {
      const url = new URL(input);
      if (url.origin !== origin || url.username || url.password || url.hash || url.href !== input) throw new Error("Invalid functional target");
      const read = method === "GET" && body === undefined && allowedRead(url);
      const save = method === "POST" && writes.has(input) && typeof body === "string";
      if (!read && !save) throw new Error("Not an allowed registry read or disposable draft save");
      return send(input, {
        method, body, signal, mode: "same-origin", credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
        headers: { Accept: "application/json", ...(save && { "Content-Type": "application/json" }) },
      });
    },
  };
}
