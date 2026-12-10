import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/DMA/",
  plugins: [react()],
  test: {
    environment: "node",
    // .jsx — render-тесты каркаса и форм (skeleton-restore, agg-from-snapshot, FE-015): рендер в строку, не grep
    include: ["src/__tests__/**/*.test.{js,mjs,jsx}"],
  },
});
