import { defineConfig } from "vite";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL(".", import.meta.url));

// Relative base so the same bundle loads from a desktop window and from an extension page.
export default defineConfig({
  base: "./",
  clearScreen: false,
  worker: { format: "es" },
  server: { port: 1431, strictPort: true, host: "127.0.0.1" },
  build: {
    target: "chrome110",
    minify: "esbuild",
    sourcemap: false,
    emptyOutDir: true,
    rollupOptions: {
      // The notch and the full desktop app are two windows of one frontend
      // project. They share all state/components; only their entry shell differs.
      input: {
        render: resolve(projectRoot, "render.html"),
        pill: resolve(projectRoot, "index.html"),
        call: resolve(projectRoot, "call.html"),
        app: resolve(projectRoot, "app.html"),
        screenGlow: resolve(projectRoot, "edge-glow.html"),
        memory: resolve(projectRoot, "memory.html"),
        settings: resolve(projectRoot, "settings.html"),
      },
    },
  },
});
