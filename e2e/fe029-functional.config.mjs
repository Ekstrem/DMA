import { chromium, defineConfig } from "@playwright/test";
import { existsSync } from "node:fs";

// Functional ONLY: real test APIs, test-only LiveDma entry, NOT a test of OIDC/TLS/JWT.
if (process.env.E2E_FUNCTIONAL !== "1") throw new Error("NOT_TESTED: explicit functional test opt-in required");
if (process.env.CI !== "true") throw new Error("NOT_TESTED: functional browser run only in authorized CI/CD job");
const required = ["E2E_FUNCTIONAL_URL", "E2E_FUNCTIONAL_APPROVED_URL", "E2E_FUNCTIONAL_BUILD_SHA",
  "E2E_FUNCTIONAL_BCC_ID", "E2E_FUNCTIONAL_BCC_NAME"];
const missing = required.filter((name) => !process.env[name]);
if (missing.length) throw new Error(`NOT_TESTED: missing functional fixture: ${missing.join(", ")}`);
const site = new URL(process.env.E2E_FUNCTIONAL_URL);
if (site.href !== process.env.E2E_FUNCTIONAL_APPROVED_URL || site.pathname !== "/DMA/"
    || site.search || site.hash || site.username || site.password || site.hostname !== "127.0.0.1"
    || !["http:", "https:"].includes(site.protocol)) {
  throw new Error("Refusing non-loopback, non-DMA or unapproved functional browser target");
}
if (site.protocol === "http:" && process.env.E2E_FUNCTIONAL_HTTP_LOOPBACK !== "1") {
  throw new Error("NOT_TESTED: HTTP loopback requires FE's test-entry-only HTTP reader approval");
}
if (!/^[0-9a-f]{40}$/.test(process.env.E2E_FUNCTIONAL_BUILD_SHA)) {
  throw new Error("NOT_TESTED: exact 40-character functional build SHA required");
}
if (process.env.DMA_FUNCTIONAL_ORIGIN !== site.origin
    || process.env.VITE_BUILD_SHA !== process.env.E2E_FUNCTIONAL_BUILD_SHA) {
  throw new Error("NOT_TESTED: functional build origin/SHA differ from approved CI test origin/SHA");
}
if (process.env.E2E_FUNCTIONAL_WRITE === "1") {
  let allowed;
  try { allowed = JSON.parse(process.env.DMA_FUNCTIONAL_DRAFTS); }
  catch { throw new Error("NOT_TESTED: FE functional Draft allowlist not provided"); }
  if (!process.env.E2E_FUNCTIONAL_DRAFT_ID || allowed?.bcc !== process.env.E2E_FUNCTIONAL_DRAFT_ID) {
    throw new Error("NOT_TESTED: disposable BCC fixture must match FE functional write allowlist");
  }
}
if (process.env.E2E_FUNCTIONAL_COMPLETE === "1") {
  throw new Error("NOT_READY: full five-form negative/lifecycle functional matrix has not run on real test APIs");
}
const onWindows = process.platform === "win32";
const chromiumPath = onWindows ? undefined : process.env.E2E_FUNCTIONAL_CHROMIUM_PATH || chromium.executablePath();
if (!onWindows && !existsSync(chromiumPath)) {
  throw new Error("NOT_TESTED: runner Chromium executable missing; @DO must install/approve it before CI");
}

export default defineConfig({
  testDir: ".",
  testMatch: "fe029-functional.spec.mjs",
  retries: 0, workers: 1, timeout: 45_000,
  reporter: [["list"]], outputDir: "test-results/fe029-functional",
  use: {
    baseURL: site.href,
    ...(onWindows ? { channel: "msedge" } : { launchOptions: {
      executablePath: chromiumPath,
      args: ["--proxy-server=http://127.0.0.1:9", "--proxy-bypass-list=127.0.0.1",
        "--disable-background-networking", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
    } }),
    headless: true, serviceWorkers: "block",
    ignoreHTTPSErrors: true, // ONLY isolated loopback functional transport; TLS acceptance is separate
    trace: "off", screenshot: "off" },
});
