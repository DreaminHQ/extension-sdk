import { tokenExpiresAtMs } from "./jwt.js";
import { DreaminSdkError } from "./errors.js";
import type { DreaminContext, DreaminLocationLike, DreaminTheme } from "./types.js";

export const MOCK_QUERY_PARAM = "dreamin_mock";

/** True when the page URL opts into local mock mode (`?dreamin_mock=1`). */
export function isMockRequested(location?: DreaminLocationLike): boolean {
  const search = location?.search ?? "";
  if (!search) return false;
  try {
    const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
    const value = params.get(MOCK_QUERY_PARAM);
    return value !== null && value !== "0" && value.toLowerCase() !== "false";
  } catch {
    return false;
  }
}

function b64url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  bytes.forEach((b) => {
    binary += String.fromCharCode(b);
  });
  const encoded =
    typeof btoa === "function"
      ? btoa(binary)
      : ((globalThis as { Buffer?: unknown }).Buffer as { from(v: Uint8Array): { toString(e: string): string } })
          .from(bytes)
          .toString("base64");
  return encoded.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

/** Build an unsigned JWT-shaped mock token (development only; never a secret). */
export function createMockToken(context: DreaminContext, ttlMs = 15 * 60 * 1000): string {
  const header = b64url(JSON.stringify({ alg: "none", typ: "JWT" }));
  // `jti` keeps successive mock refreshes distinct within the same second.
  const jti = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const payload = b64url(
    JSON.stringify({
      orgId: context.orgId,
      eventId: context.eventId,
      role: context.role,
      scopes: context.scopes,
      jti,
      exp: Math.floor((Date.now() + ttlMs) / 1000),
    }),
  );
  return `${header}.${payload}.mock`;
}

const MOCK_THEME: DreaminTheme = {
  paper: "#F4F7FB",
  ink: "#0B1F33",
  accent: "#005FB5",
};

const MOCK_CONTEXT: DreaminContext = {
  orgId: "org_mock",
  eventId: "evt_mock_123",
  role: "attendee",
  scopes: ["event:read", "schedule:read", "attendee:self:read", "kv:read", "kv:write", "points:award"],
  theme: MOCK_THEME,
  settings: {
    venueCity: "Example City",
  },
};

/** Default fake context used when the page enables `?dreamin_mock=1`. */
export function defaultMockContext(overrides?: Partial<DreaminContext>): DreaminContext {
  return {
    ...MOCK_CONTEXT,
    ...overrides,
    theme: { ...MOCK_THEME, ...(overrides?.theme ?? {}) },
    scopes: overrides?.scopes ?? [...MOCK_CONTEXT.scopes],
    settings: { ...MOCK_CONTEXT.settings, ...(overrides?.settings ?? {}) },
  };
}

/** A tiny in-memory KV store with the same semantics as the gateway store. */
export class MemoryKvStore {
  private readonly data = new Map<string, unknown>();

  public constructor(seed?: Record<string, unknown>) {
    if (seed) {
      for (const [key, value] of Object.entries(seed)) this.data.set(key, value);
    }
  }

  public get<T = unknown>(key: string): T | null {
    return this.data.has(key) ? (this.data.get(key) as T) : null;
  }

  public set(key: string, value: unknown): void {
    this.data.set(key, value);
  }

  public list(prefix = ""): Array<{ key: string; value: unknown }> {
    return [...this.data.entries()]
      .filter(([key]) => key.startsWith(prefix))
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => ({ key, value }));
  }

  public delete(key: string): void {
    this.data.delete(key);
  }
}

/**
 * Guard that fails loudly when a non-mock token has already expired. Mock
 * mode never throws here because its tokens are self-issued.
 */
export function assertTokenFresh(token: string, nowMs: number, isMock: boolean): void {
  if (isMock) return;
  const expiresAt = tokenExpiresAtMs(token);
  if (expiresAt !== null && expiresAt <= nowMs) {
    throw new DreaminSdkError("DreaminHQ extension context token has expired.", "token-expired");
  }
}
