import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Build identity for the Settings tab; a checkout without git reports "—".
function commit() {
  try { return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); }
  catch { return "—"; }
}
const define = {
  __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version),
  __APP_COMMIT__: JSON.stringify(commit()),
};

export default defineConfig(({ command, mode }) => {
  const { C5_API_PORT, C5_UI_PORT } = loadEnv(mode, process.cwd(), "C5_");
  const port = (raw: string | undefined) => {
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      throw new Error("C5_API_PORT ve C5_UI_PORT geçerli port numaraları olmalıdır.");
    }
    return value;
  };
  if (command === "build") return {
    plugins: [react()],
    define,
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.endsWith("/three/build/three.core.js")) return "three-core";
            if (id.endsWith("/three/build/three.module.js")) return "three-webgl";
          },
        },
      },
    },
  };
  const target = `http://127.0.0.1:${port(C5_API_PORT)}`;
  const proxy = {
    "/api": { target, changeOrigin: true },
    "/ws/fleet": { target, changeOrigin: true, ws: true },
    "/ws/ros": { target, changeOrigin: true, ws: true },
  };
  const local = { host: "127.0.0.1", port: port(C5_UI_PORT), strictPort: true, proxy };
  return { plugins: [react()], define, server: local, preview: local };
});
