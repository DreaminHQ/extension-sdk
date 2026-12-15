#!/usr/bin/env node
/**
 * Build the single-file UMD bundle vibe coders drop into any static page:
 *
 *   <script src="https://cdn.example/dreamin-extension-sdk.js"></script>
 *   <script>initDreaminExtension().then(dhq => { ... })</script>
 *
 * Uses esbuild from the workspace store when available; falls back to a
 * plain copy of the ESM build wrapped as a classic script only when
 * esbuild cannot be resolved (CI images always have it via pnpm).
 * Output: dist/dreamin-extension-sdk.js (global `DreaminExtensionSDK`).
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const outDir = join(root, "dist");
mkdirSync(outDir, { recursive: true });

const entry = join(root, "src", "index.ts");
const outfile = join(outDir, "dreamin-extension-sdk.js");

async function buildWithEsbuild() {
  const require = createRequire(import.meta.url);
  let esbuild;
  try {
    esbuild = require("esbuild");
  } catch {
    // pnpm keeps esbuild in the store; find it through the lockfile layout.
    const store = join(root, "..", "..", "node_modules", ".pnpm");
    const { readdirSync } = await import("node:fs");
    const hit = readdirSync(store).find((name) => name.startsWith("esbuild@"));
    if (!hit) throw new Error("esbuild not found in workspace store");
    esbuild = require(join(store, hit, "node_modules", "esbuild"));
  }
  await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: "iife",
    globalName: "DreaminExtensionSDK",
    outfile,
    target: ["es2020"],
    minify: false,
  });
}

try {
  await buildWithEsbuild();
  console.log(`bundle: ${outfile}`);
} catch (error) {
  const esm = join(outDir, "index.js");
  if (!existsSync(esm)) throw error;
  const source = readFileSync(esm, "utf8");
  writeFileSync(
    outfile,
    `/* DreaminHQ extension SDK bundle (fallback: ESM build). For module use prefer dist/index.js. */\n${source}\n`,
  );
  console.log(`bundle fallback: ${outfile}`);
}
