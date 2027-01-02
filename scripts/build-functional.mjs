// Disposable CI output. Neither the normal Vite entry nor its dist directory is used.
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { functionalConfig } from "./functional/policy.mjs";

const fromScript = relative => fileURLToPath(new URL(relative, import.meta.url));
const config = functionalConfig(process.env.DMA_FUNCTIONAL_ORIGIN, process.env.VITE_BUILD_SHA,
  process.env.DMA_FUNCTIONAL_DRAFTS === undefined ? {} : JSON.parse(process.env.DMA_FUNCTIONAL_DRAFTS));
const outDir = fromScript("../dist-functional");
// Never clean or overlay a prior run, even if it is ignored by Git.
await mkdir(outDir);
await build({
  root: fromScript("./functional"), configFile: fromScript("../vite.config.js"),
  envFile: false, envPrefix: [], publicDir: false,
  define: {
    "import.meta.env.VITE_BUILD_SHA": JSON.stringify(config.sha),
    "import.meta.env.DMA_INTERNAL_FUNCTIONAL": JSON.stringify(config),
    "import.meta.env.VITE_DMA_ENVIRONMENT": JSON.stringify("functional-only"),
  },
  build: { outDir, emptyOutDir: false },
});
console.log(`dtf-test ONLY: ${config.origin}/DMA/ ${config.sha}; disposable draft kinds: ${Object.keys(config.drafts).join(",") || "none"}; OIDC/transport NOT TESTED`);
