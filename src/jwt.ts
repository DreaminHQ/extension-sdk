import type {
  DreaminContext,
  DreaminContextTokenClaims,
  DreaminTheme,
} from "./types.js";

function base64UrlDecode(segment: string): string {
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (segment.length % 4)) % 4);
  // `atob` is available in browsers and modern Node; fall back to Buffer.
  if (typeof atob === "function") {
    const binary = atob(padded);
    // Decode UTF-8 bytes correctly instead of treating them as latin-1.
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  const Buf = (globalThis as { Buffer?: unknown }).Buffer as
    | { from(value: string, encoding: string): { toString(encoding: string): string } }
    | undefined;
  if (Buf) return Buf.from(padded, "base64").toString("utf-8");
  return padded;
}

/**
 * Decode (without verifying) the payload segment of a JWT-shaped context
 * token. Returns `null` for malformed or opaque tokens. Verification is the
 * host gateway's job; the SDK only reads claims to schedule token refresh.
 */
export function decodeContextToken(token: string): DreaminContextTokenClaims | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const payload = parts[1];
  if (!payload) return null;
  try {
    const parsed = JSON.parse(base64UrlDecode(payload)) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as DreaminContextTokenClaims;
    }
    return null;
  } catch {
    return null;
  }
}

/** Expiry of a token as ms since epoch, or `null` when unknown. */
export function tokenExpiresAtMs(token: string): number | null {
  const claims = decodeContextToken(token);
  if (!claims || claims.exp === undefined) return null;
  const raw = typeof claims.exp === "string" ? Number(claims.exp) : claims.exp;
  if (!Number.isFinite(raw)) return null;
  // JWT `exp` is seconds; tolerate millisecond-scale values too.
  return raw > 4_000_000_000 ? raw : raw * 1000;
}

function firstString(...values: Array<unknown>): string | undefined {
  for (const value of values) {
    if (typeof value === "string" && value.length > 0) return value;
  }
  return undefined;
}

/**
 * Normalise a host `dreamin:init` payload (or a raw context token) into the
 * public `DreaminContext` shape. Accepts both the documented field names
 * (`eventId`, `orgId`, `role`, `theme`, `scopes`, `settings`) and the JWT
 * claim names (`callerRole`, `grantedScopes`, `event_id`, ...).
 */
export function normaliseContext(
  payload: Record<string, unknown>,
  fallbackToken = "",
): DreaminContext {
  const tokenClaims = payload.token ? decodeContextToken(String(payload.token)) : null;
  const claims: Record<string, unknown> = (tokenClaims ?? {}) as Record<string, unknown>;
  const pick = (...keys: string[]): unknown => {
    for (const key of keys) {
      if (payload[key] !== undefined) return payload[key];
      if (claims[key] !== undefined) return claims[key];
    }
    return undefined;
  };

  const themeRaw = pick("theme") as DreaminTheme | undefined;
  const theme: DreaminTheme = themeRaw && typeof themeRaw === "object" ? { ...themeRaw } : {};
  // GD-32 host theme keys (ExtensionTheme): paper/surface/ink/inkSoft/muted/
  // line/accent/accentInk/accentWash/font. Map them onto the public shape.
  const paper = firstString(theme.paper, theme["--dhq-paper"]);
  const ink = firstString(theme.ink, theme["--dhq-ink"]);
  const accent = firstString(
    theme.accent,
    theme["--dhq-accent"],
    theme.accentInk,
    theme["--dhq-terra"],
    theme["--dhq-teal"],
  );
  const surface = firstString(theme.surface);
  const line = firstString(theme.line);
  const muted = firstString(theme.muted);
  const font = firstString(theme.font);
  if (surface) theme.surface = surface;
  if (line) theme.line = line;
  if (muted) theme.muted = muted;
  if (font) theme.font = font;
  if (paper) theme.paper = paper;
  if (ink) theme.ink = ink;
  if (accent) theme.accent = accent;

  const scopesRaw = pick("scopes", "grantedScopes", "granted_scopes");
  const scopes = Array.isArray(scopesRaw)
    ? scopesRaw.filter((s): s is string => typeof s === "string")
    : [];

  const settingsRaw = pick("settings", "settings_json", "settingsJson");
  const settings: Record<string, unknown> =
    settingsRaw && typeof settingsRaw === "object" && !Array.isArray(settingsRaw)
      ? (settingsRaw as Record<string, unknown>)
      : {};

  return {
    orgId: String(firstString(pick("orgId", "org_id"), pick("orgId")) ?? ""),
    eventId: String(firstString(pick("eventId", "event_id"), pick("eventId")) ?? ""),
    role: String(
      firstString(pick("role", "callerRole", "caller_role"), pick("role")) ?? "",
    ),
    scopes,
    theme,
    settings,
  };
}

/** Fallback paper / ink / accent drawn from the DreaminHQ design tokens. */
export const DEFAULT_THEME: Required<Pick<DreaminTheme, "paper" | "ink" | "accent">> = {
  paper: "#F4F7FB",
  ink: "#0B1F33",
  accent: "#005FB5",
};
