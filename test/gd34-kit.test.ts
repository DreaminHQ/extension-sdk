import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ExtensionManifestSchema } from "@dreamin/shared";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

const EXAMPLES = ["carpool-board", "swag-size-wall", "salesforce-custom-widget"] as const;

describe("GD-34 vibe-coder kit", () => {
  it.each(EXAMPLES)("example %s manifest validates against the shared schema", (name) => {
    const manifest = JSON.parse(read(`examples/${name}/dreamin-extension.json`)) as unknown;
    const parsed = ExtensionManifestSchema.parse(manifest);
    expect(parsed.slots.length).toBeGreaterThan(0);
    expect(parsed.entryUrl.startsWith("https://")).toBe(true);
  });

  it.each(EXAMPLES)("example %s page uses the SDK bridge", (name) => {
    const html = read(`examples/${name}/index.html`);
    expect(html).toContain("DreaminExtensionSDK.initDreaminExtension");
    expect(html).toContain("dreamin-extension-sdk.js");
  });

  it("salesforce example documents the signed webhook contract", () => {
    const readme = read("examples/salesforce-custom-widget/backend/README.md");
    expect(readme).toContain("x-dreamin-signature");
    expect(readme).toContain("registration.confirmed");
  });

  it("llms-extensions.txt carries the facts an LLM needs", () => {
    const txt = readFileSync(
      join(root, "../../apps/marketing/public/llms-extensions.txt"),
      "utf8",
    );
    for (const needle of [
      "dreamin-extension.json",
      "portal.sidebar",
      "attendee.more",
      "kv:read",
      "5 MB total",
      "64 KB per value",
      "initDreaminExtension",
      "dhq.kv.list",
      "?dreamin_mock=1",
      "registration.confirmed",
    ]) {
      expect(txt).toContain(needle);
    }
  });
});
