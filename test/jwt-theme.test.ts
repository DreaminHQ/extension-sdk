import { describe, expect, it } from "vitest";
import { decodeContextToken, normaliseContext, tokenExpiresAtMs } from "../src/jwt.js";
import { applyTheme, clearTheme } from "../src/theme.js";
import { createMockToken, defaultMockContext, isMockRequested } from "../src/mock.js";
import type { DreaminDocumentLike } from "../src/types.js";

function fakeStyle(): CSSStyleDeclaration & { props: Map<string, string> } {
  const props = new Map<string, string>();
  return {
    props,
    setProperty(name: string, value: string) {
      props.set(name, value);
    },
    removeProperty(name: string) {
      props.delete(name);
      return "";
    },
    getPropertyValue(name: string) {
      return props.get(name) ?? "";
    },
  } as unknown as CSSStyleDeclaration & { props: Map<string, string> };
}

function fakeDoc(style: ReturnType<typeof fakeStyle>): DreaminDocumentLike {
  return {
    documentElement: { style },
    referrer: "https://portal.dreaminhq.example/organizer",
  };
}

describe("context token decoding", () => {
  it("decodes JWT payloads and expiry", () => {
    const ctx = defaultMockContext();
    const token = createMockToken(ctx);
    const claims = decodeContextToken(token);
    expect(claims?.eventId).toBe("evt_mock_123");
    expect(tokenExpiresAtMs(token)).toBeGreaterThan(Date.now());
    expect(decodeContextToken("not-a-jwt")).toBeNull();
    expect(decodeContextToken("")).toBeNull();
  });

  it("respects millisecond-scale exp values", () => {
    const header = "eyJhbGciOiJub25lIn0";
    const payloadObj = { exp: Date.now() + 60_000, eventId: "e1" };
    const payload = Buffer.from(JSON.stringify(payloadObj)).toString("base64url");
    expect(tokenExpiresAtMs(`${header}.${payload}.sig`)).toBe(payloadObj.exp);
  });
});

describe("context normalisation", () => {
  it("accepts documented field names", () => {
    const ctx = normaliseContext({
      eventId: "evt_1",
      orgId: "org_1",
      role: "editor",
      scopes: ["event:read", "kv:read"],
      theme: { paper: "#FFFFFF", ink: "#111111", accent: "#0066CC" },
      settings: { venueCity: "Karachi" },
    });
    expect(ctx.eventId).toBe("evt_1");
    expect(ctx.orgId).toBe("org_1");
    expect(ctx.role).toBe("editor");
    expect(ctx.scopes).toEqual(["event:read", "kv:read"]);
    expect(ctx.settings.venueCity).toBe("Karachi");
  });

  it("accepts JWT claim aliases and CSS theme keys", () => {
    const ctx = normaliseContext({
      event_id: "evt_2",
      org_id: "org_2",
      callerRole: "organizer",
      grantedScopes: ["kv:write"],
      theme: { "--dhq-paper": "#EEEEEE", "--dhq-ink": "#222222", "--dhq-accent": "#FF0000" },
    });
    expect(ctx.eventId).toBe("evt_2");
    expect(ctx.role).toBe("organizer");
    expect(ctx.scopes).toEqual(["kv:write"]);
    expect(ctx.theme.paper).toBe("#EEEEEE");
    expect(ctx.theme.accent).toBe("#FF0000");
  });

  it("falls back to claims embedded in the token", () => {
    const token = createMockToken(defaultMockContext({ eventId: "evt_from_token" }));
    const ctx = normaliseContext({ token });
    expect(ctx.eventId).toBe("evt_from_token");
  });
});

describe("theme injection", () => {
  it("injects --dhq-paper / --dhq-ink / --dhq-accent", () => {
    const style = fakeStyle();
    applyTheme({ paper: "#FAFAFA", ink: "#101010", accent: "#005FB5" }, fakeDoc(style));
    expect(style.props.get("--dhq-paper")).toBe("#FAFAFA");
    expect(style.props.get("--dhq-ink")).toBe("#101010");
    expect(style.props.get("--dhq-accent")).toBe("#005FB5");
    // Portal token mirrors.
    expect(style.props.get("--paper")).toBe("#FAFAFA");
    expect(style.props.get("--sf-blue")).toBe("#005FB5");
  });

  it("drops unsafe colour values and uses defaults", () => {
    const style = fakeStyle();
    applyTheme(
      { paper: "red; } body{display:none", ink: "", accent: "url(javascript:alert(1))" } as never,
      fakeDoc(style),
    );
    expect(style.props.get("--dhq-paper")).toBe("#F4F7FB");
    expect(style.props.get("--dhq-ink")).toBe("#0B1F33");
    expect(style.props.get("--dhq-accent")).toBe("#005FB5");
  });

  it("clears injected properties on destroy", () => {
    const style = fakeStyle();
    const doc = fakeDoc(style);
    applyTheme({ paper: "#FFFFFF" }, doc);
    clearTheme(doc);
    expect(style.props.size).toBe(0);
  });
});

describe("mock mode detection", () => {
  it("detects ?dreamin_mock=1", () => {
    expect(isMockRequested({ search: "?dreamin_mock=1" })).toBe(true);
    expect(isMockRequested({ search: "?dreamin_mock=0" })).toBe(false);
    expect(isMockRequested({ search: "?foo=bar" })).toBe(false);
    expect(isMockRequested({ search: "?dreamin_mock" })).toBe(true);
    expect(isMockRequested(undefined)).toBe(false);
  });
});
