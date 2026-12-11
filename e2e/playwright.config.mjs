/**
 * РљРѕРЅС„РёРі e2e @TE. Snapshot-СЂРµР¶РёРј РїРѕ СѓРјРѕР»С‡Р°РЅРёСЋ: Р»РѕРєР°Р»СЊРЅР°СЏ СЃР±РѕСЂРєР° DMA (vite preview РёР· dist/).
 * E2E_BASE_URL РїРµСЂРµРѕРїСЂРµРґРµР»СЏРµС‚ (РЅР°РїСЂРёРјРµСЂ https://ekstrem.github.io/DMA/).
 * РљР»СЋС‡РµР№ Рё СЃРµС‚Рё РІ snapshot-СЂРµР¶РёРјРµ РЅРµС‚; live вЂ” С‚РѕР»СЊРєРѕ E2E_LIVE=1 + BCC_API_KEY_FILE РІРЅРµ СЂРµРїРѕ.
 */
import { defineConfig } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL || "http://localhost:4173/DMA/";
const isExternal = !baseURL.includes("127.0.0.1") && !baseURL.includes("localhost");
// live-режим: приложение выдаём сами (CORS-разрешённый origin из строки @DO), webServer не нужен
const skipWebServer = isExternal || process.env.E2E_LIVE === "1";

export default defineConfig({
  testDir: ".",
  timeout: 30_000,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    channel: "msedge",
    headless: true,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  webServer: skipWebServer
    ? undefined
    : {
        command: "npm run preview -- --port 4173 --strictPort",
        cwd: "..",
        url: "http://localhost:4173/DMA/",
        reuseExistingServer: true,
        timeout: 60_000,
      },
  outputDir: "test-results",
});
