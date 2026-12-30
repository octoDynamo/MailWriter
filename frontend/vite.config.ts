import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Builds a static, fully offline app into ../ui (served by serve.py on 127.0.0.1)
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: "./",
  build: { outDir: "../ui", emptyOutDir: true },
});
