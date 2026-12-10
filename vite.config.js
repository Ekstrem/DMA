import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/DMA/",
  plugins: [react()],
  test: {
    environment: "node",
    // .jsx — render-тесты каркаса (skeleton-restore): рендер компонентов в строку, не grep по исходникам
    include: ["src/__tests__/**/*.test.{js,mjs,jsx}"],
  },
});
