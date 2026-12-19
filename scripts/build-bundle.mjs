#!/usr/bin/env node
/**
 * Build the single-file UMD bundle vibe coders drop into any static page:
 *
 *   <script src="https://cdn.dreaminhq.com/sdk/dreamin-extension-sdk.js"></script>
 *   <script>initDreaminExtension().then(dhq => { ... })</script>
 *
 * Output: dist/dreamin-extension-sdk.js (global `DreaminExtensionSDK`).
 * Falls back to wrapping the ESM build when esbuild is unavailable.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const outDir = join(root, "dist");
mkdirSync(outDir, { recursive: true });

const entry = join(root, "src", "index.ts");
const outfile = join(outDir, "dreamin-extension-sdk.js");

async function buildWithEsbuild() {
  const { build } = await import("esbuild");
  await build({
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
