import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: "/web/",
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:7676",
      "/mcp": "http://127.0.0.1:7676",
      "/oauth": "http://127.0.0.1:7676",
      "/.well-known": "http://127.0.0.1:7676",
    },
  },
  build: {
    outDir: "../dist/web",
    emptyOutDir: true,
  },
});
