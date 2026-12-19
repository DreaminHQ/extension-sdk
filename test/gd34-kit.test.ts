import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

const EXAMPLES = ["carpool-board", "swag-size-wall", "salesforce-custom-widget"] as const;

describe("GD-34 vibe-coder kit", () => {
  it.each(EXAMPLES)("example %s manifest carries the required fields", (name) => {
    const manifest = JSON.parse(read(`examples/${name}/dreamin-extension.json`)) as {
      schemaVersion?: number;
      id?: string;
      name?: string;
      slots?: unknown[];
      scopes?: unknown[];
      entryUrl?: string;
    };
    expect(manifest.schemaVersion).toBe(1);
    expect(typeof manifest.id).toBe("string");
    expect(typeof manifest.name).toBe("string");
    expect(Array.isArray(manifest.slots)).toBe(true);
    expect((manifest.slots ?? []).length).toBeGreaterThan(0);
    expect(Array.isArray(manifest.scopes)).toBe(true);
    expect(manifest.entryUrl?.startsWith("https://")).toBe(true);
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
});
