import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const apiTarget = process.env.VIDYA_API_URL || "http://127.0.0.1:31415";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
  server: {
    host: "0.0.0.0",
    port: 4173,
    proxy: {
      "/api": {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
});
