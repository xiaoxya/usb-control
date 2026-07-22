import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, process.cwd(), "");
  return {
    plugins: [react()],
    server: {
      host: "0.0.0.0",
      allowedHosts: ["terminal.local"],
      proxy: { "/api": environment.VITE_DEV_PROXY_TARGET || "http://localhost:3000" },
    },
    test: { environment: "jsdom", setupFiles: "./src/test-setup.ts" },
  };
});
