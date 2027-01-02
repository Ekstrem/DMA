import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveSession } from "../lib/live-session.js";
import { createTestIdp } from "./oidc-fixture.js";

// Exercise the real OIDC client, Web Crypto and signed ID tokens. Intercept every
// fetch, including unexpected requests; no browser, live server or credentials.
const idp = createTestIdp();
const issuer = idp.discovery.issuer;
const redirect = "https://portal.test/DMA/";
let storage, request, discovery, issue;

beforeEach(() => {
  vi.stubEnv("VITE_OIDC_ISSUER", issuer);
  vi.stubEnv("VITE_OIDC_CLIENT_ID", "dma");
  vi.stubEnv("VITE_OIDC_SCOPE", "profile dtf.read");
  vi.stubEnv("VITE_OIDC_WRITE_SCOPE", "dtf.write");
  request = null;
  storage = new Map();
  const location = new URL(redirect);
  location.replace = vi.fn(href => { request = new URL(href); });
  vi.stubGlobal("window", {
    location,
    history: { replaceState: vi.fn((_, __, href) => { location.href = href; }) },
    sessionStorage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
  });
  discovery = { ...idp.discovery };
  issue = args => idp.tokens(args);
  vi.stubGlobal("fetch", vi.fn(async (url, init) => {
    if (url === `${issuer}/.well-known/openid-configuration`) return Response.json(discovery);
    if (url === idp.discovery.jwks_uri) return Response.json(idp.jwks);
    if (url === idp.discovery.token_endpoint && init.method === "POST") {
      const nonce = request.searchParams.get("nonce");
      const scope = request.searchParams.get("scope");
      return Response.json(await issue({ nonce, scope }));
    }
    throw new Error("Unexpected request");
  }));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function callback(params = {}) {
  const url = new URL(redirect);
  url.search = new URLSearchParams({
    state: request.searchParams.get("state"), code: "test-code", ...params,
  }).toString();
  window.location.href = url.href;
  return createLiveSession(); // new document after the redirect
}

const posts = () => fetch.mock.calls.filter(([, init]) => init.method === "POST");

async function signIn() {
  const { login } = createLiveSession();
  await login();
  const session = callback();
  await session.restore();
  return session;
}

describe("browser OIDC authorization code flow", () => {
  it("coalesces StrictMode effects, exchanges the code once with S256 and saves no tokens", async () => {
    const { restore, login, getAccessToken } = createLiveSession();
    expect(await restore()).toBeNull();
    expect(await getAccessToken()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    await Promise.all([login(), login()]);
    expect(window.location.replace).toHaveBeenCalledTimes(1);
    expect(request.origin + request.pathname).toBe(idp.discovery.authorization_endpoint);
    const auth = Object.fromEntries(request.searchParams);
    expect(auth).toMatchObject({
      client_id: "dma", redirect_uri: redirect, response_type: "code", response_mode: "query",
      prompt: "login", scope: "openid profile dtf.read dtf.write", code_challenge_method: "S256",
    });
    expect(auth.state).toBeTruthy();
    expect(auth.nonce).toBeTruthy();
    expect(auth.state).not.toEqual(auth.nonce);
    expect(auth).not.toHaveProperty("code_verifier");
    expect(auth).not.toHaveProperty("client_secret");

    issue = args => idp.tokens({ ...args, refresh_token: "unused-refresh" });
    const session = callback();
    const first = session.restore();
    expect(window.location.href).toBe(redirect); // scrubbed before any await
    expect(session.restore()).toBe(first);
    const user = { name: "Test User", canWrite: true };
    expect(await first).toEqual(user);
    expect(await session.restore()).toEqual(user);
    const { getAccessToken: token, logout } = session;
    expect(await token()).toBe("test-access-token");
    expect(posts()).toHaveLength(1);
    const [[url, init]] = posts();
    expect(url).toBe(idp.discovery.token_endpoint);
    const { code_verifier: verifier, ...body } = Object.fromEntries(init.body);
    expect(body).toEqual({ grant_type: "authorization_code", client_id: "dma", redirect_uri: redirect, code: "test-code" });
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(auth.code_challenge);
    for (const [, options] of fetch.mock.calls) {
      expect(options).toMatchObject({ referrerPolicy: "no-referrer", credentials: "omit", cache: "no-store", redirect: "error" });
    }
    expect([...storage.keys()]).toEqual(["dma.oidc.resume"]);
    expect([...storage.values()].join()).not.toMatch(/test-access-token|unused-refresh|eyJ|Test User|test-code/);
    expect([...storage.values()].join()).not.toContain(verifier);
    await logout();
    expect(await token()).toBeNull();
    expect(await session.restore()).toBeNull();
    expect(storage.size).toBe(0);
    expect(posts()).toHaveLength(1);
  });

  it.each([
    ["dtf.write", undefined], ["dtf.write", "dtf.write.other"], ["dtf.write", "openid dtf.read"],
    ["", "openid dtf.write"], ["dtf.write", "dtf.write invalid\tscope"],
  ])("fails closed for write config '%s' and granted scope '%s'", async (write, scope) => {
    vi.stubEnv("VITE_OIDC_WRITE_SCOPE", write);
    issue = args => idp.tokens({ ...args, scope, claims: { canWrite: true, role: "author" } });
    const session = await signIn();
    expect((await session.restore()).canWrite).toBe(false);
  });

  it("does one new SSO grant on reload and uses only the new rights", async () => {
    await signIn();
    const previous = request;
    const reloaded = createLiveSession();
    expect(await reloaded.getAccessToken()).toBeNull();
    await Promise.all([reloaded.restore(), reloaded.restore()]);
    expect(request.searchParams.get("prompt")).toBe("none");
    for (const key of ["nonce", "state", "code_challenge"]) {
      expect(request.searchParams.get(key)).not.toBe(previous.searchParams.get(key));
    }
    issue = args => idp.tokens({ ...args, scope: "openid dtf.read", access_token: "new-token" });
    const renewed = callback();
    expect((await renewed.restore()).canWrite).toBe(false);
    expect(await renewed.getAccessToken()).toBe("new-token");
    expect(posts()).toHaveLength(2);
  });

  it("stops after denied silent login, without a redirect loop", async () => {
    await signIn();
    await createLiveSession().restore();
    const denied = callback({ error: "login_required", error_description: "private" });
    window.location.searchParams.delete("code");
    expect(await denied.restore()).toBeNull();
    expect(window.location.href).toBe(redirect);
    expect(await createLiveSession().restore()).toBeNull();
    expect(window.location.replace).toHaveBeenCalledTimes(2);
    expect(storage.size).toBe(0);
    expect(posts()).toHaveLength(1);
  });

  it("requires fresh login at expiry without using a refresh token", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    issue = args => idp.tokens({ ...args, refresh_token: "unused-refresh", expires_in: 30 });
    const session = await signIn();
    vi.setSystemTime(Date.now() + 30_000);
    expect(await session.getAccessToken()).toBeNull();
    expect(await session.restore()).toBeNull();
    expect(storage.size).toBe(0);
    expect(posts()).toHaveLength(1);
  });

  it("does not resurrect a logged-out session when a delayed token response arrives", async () => {
    let notify, release;
    const started = new Promise(resolve => { notify = resolve; });
    const wait = new Promise(resolve => { release = resolve; });
    issue = async args => {
      notify();
      await wait;
      return idp.tokens(args);
    };
    await createLiveSession().login();
    const session = callback();
    const restore = session.restore();
    await started;
    await session.logout();
    release();
    await expect(restore).rejects.toThrow("OIDC");
    expect(await session.getAccessToken()).toBeNull();
    expect(storage.size).toBe(0);
  });
});

describe("unconfigured login degrades to anonymous read-only", () => {
  it.each([
    ["VITE_OIDC_CLIENT_ID", ""], ["VITE_OIDC_ISSUER", ""],
  ])("stays in anonymous read-only mode with %s=%s", async (key, value) => {
    vi.stubEnv(key, value);
    const session = createLiveSession();
    await expect(session.restore()).resolves.toEqual({ anonymous: true, canWrite: false });
    expect(await session.getAccessToken()).toBeNull();
    await expect(session.login()).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    expect(storage.size).toBe(0);
  });

  it.each([
    ["VITE_OIDC_ISSUER", "http://issuer.test"],
    ["VITE_OIDC_ISSUER", "https://user:pass@issuer.test"], ["VITE_OIDC_ISSUER", "https://issuer.test?x=1"],
    ["VITE_OIDC_WRITE_SCOPE", "openid"], ["VITE_OIDC_WRITE_SCOPE", "a b"],
  ])("does not contact an IdP with invalid setting %s=%s", async (key, value) => {
    vi.stubEnv(key, value);
    const session = createLiveSession();
    await expect(session.restore()).rejects.toThrow("OIDC");
    await expect(session.login()).rejects.toThrow("OIDC");
    expect(await session.getAccessToken()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { issuer: "https://wrong.test" }, { authorization_endpoint: "http://wrong.test" },
    { token_endpoint: "http://wrong.test" }, { jwks_uri: "http://wrong.test" },
    { code_challenge_methods_supported: ["plain"] }, { id_token_signing_alg_values_supported: ["none", "HS256"] },
  ])("does not redirect to an invalid discovery document: %o", async fields => {
    Object.assign(discovery, fields);
    await expect(createLiveSession().login()).rejects.toThrow("OIDC");
    expect(request).toBeNull();
    expect(posts()).toHaveLength(0);
  });

  it.each(["?code=private&state=x", "?id_token=private", "?error=denied&error_description=private"])(
    "cleans unsolicited query responses in anonymous mode: %s", async suffix => {
      vi.stubEnv("VITE_OIDC_CLIENT_ID", "");
      window.location.href = redirect + suffix;
      await expect(createLiveSession().restore()).resolves.toEqual({ anonymous: true, canWrite: false });
      expect(window.location.href).toBe(redirect);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("rejects unsolicited token fragments in anonymous mode", async () => {
    vi.stubEnv("VITE_OIDC_CLIENT_ID", "");
    window.location.href = redirect + "#access_token=private";
    await expect(createLiveSession().restore()).rejects.toThrow();
    expect(window.location.href).toBe(redirect);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("invalidates an existing session on a malformed callback", async () => {
    const session = await signIn();
    window.location.hash = "#access_token=untrusted";
    await expect(session.restore()).rejects.toThrow("OIDC");
    expect(window.location.href).toBe(redirect);
    expect(await session.getAccessToken()).toBeNull();
    expect(storage.size).toBe(0);
    expect(posts()).toHaveLength(1);
  });

  it("fails closed and sanitizes errors when sessionStorage is blocked", async () => {
    Object.defineProperty(window, "sessionStorage", { get() { throw new Error("private"); } });
    const session = createLiveSession();
    await expect(session.restore()).rejects.toThrow("OIDC");
    await expect(session.login()).rejects.toThrow("OIDC");
    await expect(session.logout()).rejects.toThrow("OIDC");
    expect(await session.getAccessToken()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["bad-state", "duplicate", "wrong-issuer", "expired", "replay", "different-client", "missing-state"])(
    "prevents code exchange on %s", async problem => {
      vi.useFakeTimers({ toFake: ["Date"] });
      await createLiveSession().login();
      const session = callback();
      const params = window.location.searchParams;
      if (problem === "bad-state") params.set("state", "bogus");
      if (problem === "duplicate") params.append("code", "second-code");
      if (problem === "wrong-issuer") params.set("iss", "https://wrong.test");
      if (problem === "expired") vi.setSystemTime(Date.now() + 11 * 60_000);
      if (problem === "replay") storage.clear();
      if (problem === "different-client") vi.stubEnv("VITE_OIDC_CLIENT_ID", "other");
      if (problem === "missing-state") {
        params.delete("state");
        const transaction = JSON.parse(storage.get("dma.oidc.pkce"));
        delete transaction.state;
        storage.set("dma.oidc.pkce", JSON.stringify(transaction));
      }
      await expect(session.restore()).rejects.toThrow("OIDC");
      expect(await session.getAccessToken()).toBeNull();
      expect(window.location.href).toBe(redirect);
      expect(storage.size).toBe(0);
      expect(posts()).toHaveLength(0);
    },
  );

  it.each([
    { claims: { nonce: "wrong" } }, { claims: { iss: "https://wrong.test" } }, { claims: { aud: "other" } },
    { claims: { sub: " " } }, { claims: { exp: 1 } }, { claims: { iat: 9999999999 } },
    { expires_in: 0 }, { expires_in: 3601 }, { id_token: undefined }, { token_type: "DPoP" },
  ])("rejects an invalid token response: %o", async fields => {
    issue = args => idp.tokens({ ...args, ...fields });
    await createLiveSession().login();
    const session = callback();
    await expect(session.restore()).rejects.toThrow("OIDC");
    expect(await session.getAccessToken()).toBeNull();
    expect(storage.size).toBe(0);
  });

  it("checks the actual ID token signature, not just its claims", async () => {
    issue = createTestIdp().tokens; // identical issuer, aud and kid, different signing key
    await createLiveSession().login();
    const session = callback();
    await expect(session.restore()).rejects.toThrow("OIDC");
    expect(await session.getAccessToken()).toBeNull();
  });

  it("does not expose provider errors, callback parameters, codes or nested causes", async () => {
    await createLiveSession().login();
    const session = callback({ error: "access_denied", error_description: "private" });
    const error = await session.restore().catch(value => value);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/OIDC/);
    expect(error.stack).not.toMatch(/private|access_denied|test-code/);
    expect(error.cause).toBeUndefined();
    expect(window.location.href).toBe(redirect);
    expect(posts()).toHaveLength(0);
  });
});
