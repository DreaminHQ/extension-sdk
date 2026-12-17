/**
 * Shared types for the DreaminHQ extension host bridge.
 *
 * These shapes follow `docs/EXTENSIONS-SDK-SPEC.md` section 3 (GD-33):
 * the host (`ExtensionFrame`, GD-32) opens the bridge with `dreamin:init`,
 * the extension reports `dreamin:resize` and `dreamin:toast`, and the
 * extension requests a fresh context token with `dreamin:refresh-token`.
 */

/** Theme tokens handed to the extension by the host portal. */
export interface DreaminTheme {
  /** Paper / canvas colour. */
  paper?: string;
  /** Card / panel surface colour (GD-32 host `ExtensionTheme.surface`). */
  surface?: string;
  /** Primary ink / text colour. */
  ink?: string;
  /** Brand accent colour. */
  accent?: string;
  accentInk?: string;
  accentWash?: string;
  line?: string;
  muted?: string;
  font?: string;
  inkSoft?: string;
  /** Allow the SDK to keep any other host theme keys (forward compatible). */
  [key: string]: string | boolean | number | undefined;
}

/** Extension context handed to the extension by the portal host. */
export interface DreaminContext {
  orgId: string;
  eventId: string;
  role: string;
  scopes: string[];
  theme: DreaminTheme;
  settings: Record<string, unknown>;
}

/** Extension context JWT fields issued by `POST /context-token` (GD-31). */
export interface DreaminContextTokenClaims {
  orgId?: string;
  eventId?: string;
  extensionId?: string;
  role?: string;
  /** ISO timestamp or unix seconds at which the token expires. */
  exp?: number | string;
  scopes?: string[];
  [key: string]: unknown;
}

/** Event summary returned by `dhq.api.getEvent()`. */
export interface DreaminEvent {
  id: string;
  name: string;
  startsAt?: string | null;
  endsAt?: string | null;
  timezone?: string | null;
  city?: string | null;
  theme?: DreaminTheme;
  [key: string]: unknown;
}

/** Session / schedule row returned by `dhq.api.getSchedule()`. */
export interface DreaminScheduleItem {
  id?: string;
  title?: string;
  startsAt?: string | null;
  endsAt?: string | null;
  room?: string | null;
  track?: string | null;
  speakers?: string[];
  [key: string]: unknown;
}

/** Speaker returned by `dhq.api.getSpeakers()`. */
export interface DreaminSpeaker {
  id: string;
  name: string;
  bio?: string | null;
  photoUrl?: string | null;
  company?: string | null;
  title?: string | null;
  [key: string]: unknown;
}

/** Current attendee returned by `dhq.api.getMe()`. Pairwise actor id, never raw PII. */
export interface DreaminMe {
  actorId?: string | null;
  role?: string | null;
  displayName?: string | null;
  [key: string]: unknown;
}

/** Scoped JSON key/value store for this extension + event (GD-31). */
export interface DreaminKv {
  get<T = unknown>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<void>;
  list(prefix?: string): Promise<Array<{ key: string; value: unknown }>>;
  delete(key: string): Promise<void>;
}

/** Host public-API wrappers (GD-33). Requires the matching scope. */
export interface DreaminApi {
  getEvent(): Promise<DreaminEvent>;
  getSchedule(): Promise<DreaminScheduleItem[]>;
  getSpeakers(): Promise<DreaminSpeaker[]>;
  getMe(): Promise<DreaminMe>;
  awardPoints(reason: string, points: number): Promise<unknown>;
}

/** Host UI helpers (GD-33). */
export interface DreaminUi {
  toast(message: string): void;
  resize(height?: number): void;
  /** Ask the host to navigate (`dreamin:navigate`, GD-32). */
  navigate(path: string): void;
}

/** Full handle returned by `initDreaminExtension()`. */
export interface DreaminExtension {
  context: DreaminContext;
  kv: DreaminKv;
  api: DreaminApi;
  ui: DreaminUi;
  /** Refresh the 15 minute context token now; resolves with the fresh claims. */
  refreshToken(): Promise<DreaminContextTokenClaims>;
  /** Current context token (snapshot; prefer `refreshToken()` for identity fields). */
  token: string;
  /** Whether the bridge is running against the local mock host. */
  isMock: boolean;
  /** Stop listeners (handshake timer, refresh timer, resize observer). */
  destroy(): void;
}

/** Options accepted by `initDreaminExtension()`. */
export interface InitOptions {
  /**
   * Origin of the host portal that owns this iframe. Used as the
   * `targetOrigin` for every postMessage. Defaults to the referrer origin,
   * then `document.referrer`, then `"*"` for local development only.
   * Never allow `"*"` in production (GD-32 security rules).
   */
  hostOrigin?: string;
  /** Gateway base URL used by the direct-fetch KV / API transport. */
  apiBaseUrl?: string;
  /** Force local mock mode (also enabled by `?dreamin_mock=1`). */
  mock?: boolean;
  /** Handshake timeout in ms. Default 5000. */
  timeoutMs?: number;
  /** Scheme used to normalise the handshake payload. Default `"dreamin:init"`. */
  scheme?: string;
  /** Refresh the token when this many ms remain before expiry. Default 60_000. */
  refreshSkewMs?: number;
  /** Disable the automatic refresh timer (tests and advanced hosts). */
  autoRefresh?: boolean;
  /** Dependency-injected window for tests / SSR. Defaults to global `window`. */
  window?: DreaminWindowLike;
  /** Dependency-injected location. Defaults to `window.location`. */
  location?: DreaminLocationLike;
  /** Dependency-injected document. Defaults to `window.document`. */
  document?: DreaminDocumentLike;
  /** Dependency-injected fetch. Defaults to `window.fetch`. */
  fetch?: typeof fetch;
  /** Dependency-injected timers. */
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (handle: unknown) => void;
  /** Clock, milliseconds since epoch. */
  now?: () => number;
  /** Mock context to use in mock mode. */
  mockContext?: Partial<DreaminContext>;
  /** Mock KV seed (JSON object) for mock mode. */
  mockKv?: Record<string, unknown>;
}

/** Minimal structural window surface the SDK needs. */
export interface DreaminWindowLike {
  location?: DreaminLocationLike;
  document?: DreaminDocumentLike;
  parent?: { postMessage(message: unknown, targetOrigin: string): void } | null;
  fetch?: typeof fetch;
  addEventListener?(type: string, listener: (event: unknown) => void): void;
  removeEventListener?(type: string, listener: (event: unknown) => void): void;
  getComputedStyle?(element: Element): { height?: string; width?: string };
}

/** Minimal structural location surface the SDK needs. */
export interface DreaminLocationLike {
  search?: string;
  hostname?: string;
  origin?: string;
  protocol?: string;
  href?: string;
}

/** Minimal structural document surface the SDK needs. */
export interface DreaminDocumentLike {
  referrer?: string;
  documentElement?: {
    style?: CSSStyleDeclaration;
    clientHeight?: number;
    clientWidth?: number;
    scrollHeight?: number;
    scrollWidth?: number;
  } | null;
  body?: {
    scrollHeight?: number;
    offsetHeight?: number;
    style?: CSSStyleDeclaration;
  } | null;
  querySelector?(selector: string): Element | null;
  createElement?(tag: string): HTMLStyleElement | HTMLElement;
  head?: { appendChild?(node: unknown): unknown } | null;
}
