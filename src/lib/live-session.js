import * as oauth from "oauth4webapi";

// Only a single-use PKCE transaction and a reload hint survive navigation. Neither
// authorizes anything: a new document always needs a new grant from the IdP.
const TRANSACTION = "dma.oidc.pkce";
const RESUME = "dma.oidc.resume";
const LOGIN_TIMEOUT = 10 * 60_000;
const CONFIG_ERROR = Symbol("invalid OIDC settings");
const STANDARD_SCOPES = ["openid", "profile", "email", "address", "phone", "offline_access"];
const SCOPE = /^[\x21\x23-\x5B\x5D-\x7E]+$/; // RFC 6749 scope-token

function clearStorage() {
  try {
    window.sessionStorage.removeItem(RESUME);
    window.sessionStorage.removeItem(TRANSACTION);
  } catch {
    throw new Error("Не удалось очистить данные входа через OIDC.");
  }
}

function https(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash) throw new Error();
  return url;
}

function settings() {
  const issuerEnv = import.meta.env.VITE_OIDC_ISSUER;
  const clientId = import.meta.env.VITE_OIDC_CLIENT_ID?.trim();
  // Owner directive 2027-01-02: when no login provider is configured the app
  // stays available in read-only mode. The server decides what anonymous
  // callers may see; malformed (present but invalid) values still throw.
  if (!issuerEnv || !clientId) return { anonymous: true };
  try {
    const issuer = https(issuerEnv);
    const redirect = new URL(import.meta.env.BASE_URL, window.location.origin);
    if (issuer.search || redirect.origin !== window.location.origin ||
        (redirect.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(redirect.hostname))) {
      throw CONFIG_ERROR;
    }
    const write = import.meta.env.VITE_OIDC_WRITE_SCOPE?.trim();
    const extra = import.meta.env.VITE_OIDC_SCOPE?.trim().split(/\s+/) ?? [];
    const scopes = new Set(["openid", ...extra, write].filter(Boolean));
    if (STANDARD_SCOPES.includes(write) || scopes.has("offline_access") ||
        [...scopes].some(s => !SCOPE.test(s))) throw CONFIG_ERROR;
    const scope = [...scopes].join(" ");
    const client = { client_id: clientId, [oauth.clockTolerance]: 60 };
    const binding = JSON.stringify([issuer, clientId, redirect, scope, write]);
    return { issuer, client, redirect: redirect.href, scope, write, binding };
  } catch {
    throw CONFIG_ERROR;
  }
}

async function discover({ issuer }, options) {
  const response = await oauth.discoveryRequest(issuer, options);
  const server = await oauth.processDiscoveryResponse(issuer, response);
  https(server.authorization_endpoint);
  https(server.token_endpoint);
  https(server.jwks_uri);
  const pkce = server.code_challenge_methods_supported;
  if (pkce !== undefined && (!Array.isArray(pkce) || !pkce.includes("S256"))) throw new Error();
  server.id_token_signing_alg_values_supported = (server.id_token_signing_alg_values_supported ?? ["RS256"])
    .filter(alg => alg === "RS256" || alg === "EdDSA");
  if (!server.id_token_signing_alg_values_supported.length) throw new Error();
  return server;
}

function takeCallback() {
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const tokens = ["access_token", "refresh_token", "id_token", "token"];
  const keys = [...tokens, "state", "code", "error", "error_description", "session_state", "iss", "response"];
  if (!keys.some(key => url.searchParams.has(key) || fragment.has(key))) return null;

  // Remove even unsolicited or malformed responses, synchronously before any fetch.
  window.history.replaceState(null, "", url.origin + url.pathname);
  if (url.hash || tokens.some(key => url.searchParams.has(key))) throw new Error();
  return url;
}

async function authorize(config, silent, options) {
  const server = await discover(config, options);
  const url = new URL(server.authorization_endpoint);
  const verifier = oauth.generateRandomCodeVerifier();
  const state = oauth.generateRandomState();
  const nonce = oauth.generateRandomNonce();
  const params = {
    client_id: config.client.client_id, redirect_uri: config.redirect, scope: config.scope,
    response_type: "code", response_mode: "query", prompt: silent ? "none" : "login",
    state, nonce, code_challenge_method: "S256",
    code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
  };
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  options.signal.throwIfAborted();
  window.sessionStorage.setItem(TRANSACTION, JSON.stringify({
    binding: config.binding, verifier, state, nonce, silent, created: Date.now(),
  }));
  window.location.replace(url.href);
}

async function exchange(config, callback, options) {
  const stored = window.sessionStorage.getItem(TRANSACTION);
  window.sessionStorage.removeItem(TRANSACTION);
  const { binding, verifier, nonce, state, created, silent } = JSON.parse(stored);
  if (binding !== config.binding || callback.origin + callback.pathname !== config.redirect ||
      !Number.isFinite(created) || created > Date.now() || Date.now() - created > LOGIN_TIMEOUT ||
      ![verifier, nonce, state].every(v => typeof v === "string" && /^[\w-]{43}$/.test(v))) throw new Error();

  const server = await discover(config, options);
  const { client } = config;
  let params;
  try {
    params = oauth.validateAuthResponse(server, client, callback, state);
  } catch (error) {
    if (silent && error instanceof oauth.AuthorizationResponseError &&
        ["login_required", "interaction_required", "consent_required", "account_selection_required"].includes(error.error)) {
      return null;
    }
    throw error;
  }
  const started = Date.now();
  const response = await oauth.authorizationCodeGrantRequest(
    server, client, oauth.None(), params, config.redirect, verifier, options,
  );
  const result = await oauth.processAuthorizationCodeResponse(server, client, response, {
    expectedNonce: nonce, requireIdToken: true,
  });
  await oauth.validateApplicationLevelSignature(server, response, options);
  const claims = oauth.getValidatedIdTokenClaims(result);
  const expires = Math.min(started + result.expires_in * 1000, claims.exp * 1000);
  if (!claims.sub.trim() || claims.iat > Date.now() / 1000 + 60 ||
      (claims.azp !== undefined && claims.azp !== client.client_id) ||
      result.token_type !== "bearer" || !/^[\w.~+/-]+=*$/.test(result.access_token) ||
      !Number.isFinite(expires) || expires <= Date.now() || result.expires_in > 3600) throw new Error();

  // Never infer grants from requested scopes, profile claims or an unverified
  // access JWT. The resource server remains authoritative for every operation.
  const granted = result.scope?.split(" ") ?? [];
  const canWrite = Boolean(config.write && granted.includes(config.write) && granted.every(s => SCOPE.test(s)));
  const user = { canWrite };
  if (typeof claims.name === "string" && claims.name.trim()) user.name = claims.name.trim();
  return { token: result.access_token, expires, user: Object.freeze(user) };
}

export function createLiveSession() {
  // Owner directive 2027-01-02: read-only mode without login. No token is ever
  // issued; the server remains authoritative over what anonymous callers see.
  if (settings().anonymous) {
    const user = Object.freeze({ canWrite: false, anonymous: true });
    return {
      // Unsolicited OAuth responses must be sanitized even without login configured.
      restore: async options => {
        options?.signal?.throwIfAborted?.();
        takeCallback();
        return user;
      },
      login: async () => {},
      logout: async () => {},
      getAccessToken: async () => null,
    };
  }
  let session = null;
  let pending;

  function current() {
    if (session && session.expires <= Date.now()) {
      session = null;
      window.sessionStorage.removeItem(RESUME);
    }
    return session;
  }

  async function restore(options) {
    const callback = takeCallback();
    const config = settings();
    if (!callback && session) return current()?.user ?? null;
    session = null;
    const resume = window.sessionStorage.getItem(RESUME) === config.binding;
    window.sessionStorage.removeItem(RESUME); // one attempt; never loop on denied SSO
    if (!callback) {
      if (resume) await authorize(config, true, options);
      return null;
    }
    const next = await exchange(config, callback, options);
    options.signal.throwIfAborted();
    if (next) window.sessionStorage.setItem(RESUME, config.binding);
    session = next;
    return session?.user ?? null;
  }

  async function login(options) {
    session = null;
    clearStorage();
    await authorize(settings(), false, options);
  }

  // React.StrictMode may run the same effect twice. Share the actual operation,
  // not just its result; logout must also invalidate any late callback.
  function run(action) {
    if (pending?.action === action) return pending.promise;
    pending?.controller.abort();
    const controller = new globalThis.AbortController();
    const timer = setTimeout(() => controller.abort(), 30_000);
    const promise = action({
      signal: controller.signal,
      [oauth.customFetch]: (url, init) => fetch(url, {
        ...init, credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer", redirect: "error",
      }),
    }).catch(error => {
      if (pending?.controller === controller) {
        session = null;
        clearStorage();
      }
      // Library errors can carry the full callback or token response in `cause`.
      throw new Error(error === CONFIG_ERROR ? "Вход через OIDC не настроен." : "Не удалось выполнить вход через OIDC.");
    }).finally(() => {
      clearTimeout(timer);
      if (pending?.controller === controller) pending = undefined;
    });
    pending = { action, promise, controller };
    return promise;
  }

  return {
    restore: () => run(restore),
    login: () => run(login),
    async logout() {
      pending?.controller.abort();
      pending = undefined;
      session = null;
      clearStorage();
    },
    async getAccessToken() {
      try {
        return current()?.token ?? null;
      } catch {
        return null;
      }
    },
  };
}
