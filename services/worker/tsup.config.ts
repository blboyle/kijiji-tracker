import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  outDir: "dist",
  target: "node18",
  format: ["esm"],
  bundle: true,
  splitting: false,
  sourcemap: true,
  clean: true,
  platform: "node",
  // Externalize all node_modules (keeps build simple, avoids CJS/ESM issues)
  external: [/^(?!\.|\/).*/],
});
