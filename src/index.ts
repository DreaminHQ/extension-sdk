/**
 * `@dreamin/extension-sdk` — the host bridge for sandboxed DreaminHQ
 * extensions (GD-33).
 *
 * Usage (ESM):
 *
 * ```ts
 * import { initDreaminExtension } from "@dreamin/extension-sdk";
 *
 * const dhq = await initDreaminExtension();
 * await dhq.kv.set("carpool:ride-1", { from: "City A" });
 * dhq.ui.toast("Saved");
 * ```
 *
 * Usage (single-file bundle, vibe coding):
 *
 * ```html
 * <script src="https://cdn.example.com/@dreamin/extension-sdk@0.1.0/dreamin-extension-sdk.js"></script>
 * <script>
 *   const dhq = await window.DreaminExtensionSDK.initDreaminExtension();
 * </script>
 * ```
 *
 * The host (`ExtensionFrame`, GD-32) opens the bridge with a
 * `dreamin:init` message carrying the short-lived context JWT, the event
 * theme and the install settings. The SDK injects `--dhq-paper`,
 * `--dhq-ink` and `--dhq-accent` custom properties, auto-refreshes the
 * 15 minute context token ahead of expiry, and supports a local mock mode
 * (`?dreamin_mock=1`) so extensions can be previewed outside the portal.
 */

import {
  asRecord,
  buildEnvelope,
  DREAMIN_INIT,
  DREAMIN_KV_RESULT,
  DREAMIN_NAVIGATE,
  DREAMIN_READY,
  DREAMIN_RESIZE,
  DREAMIN_REFRESH_TOKEN,
  DREAMIN_TOKEN,
  DREAMIN_TOAST,
  deriveHostOrigin,
  envelopeError,
  nextRequestId,
  onBridgeMessage,
  parseEnvelope,
  type BridgeMessageEvent,
} from "./bridge.js";
import { decodeContextToken, normaliseContext, tokenExpiresAtMs } from "./jwt.js";
import { DreaminHandshakeTimeoutError, DreaminHostError, DreaminSdkError } from "./errors.js";
import { GatewayHttpClient } from "./http.js";
import { assertTokenFresh, createMockToken, defaultMockContext, isMockRequested, MemoryKvStore } from "./mock.js";
import { applyTheme, clearTheme } from "./theme.js";
import type {
  DreaminApi,
  DreaminContext,
  DreaminContextTokenClaims,
  DreaminExtension,
  DreaminKv,
  DreaminLocationLike,
  DreaminTheme,
  DreaminWindowLike,
  InitOptions,
} from "./types.js";

export * from "./types.js";
export { DreaminApiError, DreaminHandshakeTimeoutError, DreaminHostError, DreaminSdkError } from "./errors.js";
export { decodeContextToken, normaliseContext, tokenExpiresAtMs, DEFAULT_THEME } from "./jwt.js";
export { MemoryKvStore, createMockToken, defaultMockContext, isMockRequested, MOCK_QUERY_PARAM } from "./mock.js";
export { applyTheme, clearTheme } from "./theme.js";
export {
  DREAMIN_INIT,
  DREAMIN_KV_RESULT,
  DREAMIN_NAVIGATE,
  DREAMIN_READY,
  DREAMIN_REFRESH_TOKEN,
  DREAMIN_RESIZE,
  DREAMIN_TOAST,
  DREAMIN_TOKEN,
  SDK_MESSAGE_SOURCE,
  asRecord,
  buildEnvelope,
  deriveHostOrigin,
  envelopeError,
  nextRequestId,
  onBridgeMessage,
  parseEnvelope,
} from "./bridge.js";
export { GatewayHttpClient } from "./http.js";

const DEFAULT_TIMEOUT_MS = 5000;
const DEFAULT_REFRESH_SKEW_MS = 60_000;
const REFRESH_RETRY_MS = 30_000;

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: unknown;
}

class ExtensionSession {
  private readonly win: DreaminWindowLike;
  private readonly location: DreaminLocationLike;
  private readonly doc: NonNullable<InitOptions["document"]>;
  private readonly fetchFn: typeof fetch | undefined;
  private readonly hostOrigin: string;
  private readonly scheme: string;
  private readonly timeoutMs: number;
  private readonly refreshSkewMs: number;
  private readonly autoRefresh: boolean;
  private readonly setTimeoutFn: (fn: () => void, ms: number) => unknown;
  private readonly clearTimeoutFn: (handle: unknown) => void;
  private readonly setIntervalFn: ((fn: () => void, ms: number) => unknown) | undefined;
  private readonly clearIntervalFn: ((handle: unknown) => void) | undefined;
  private readonly nowFn: () => number;

  private context: DreaminContext;
  private token = "";
  private installId: string | undefined;
  private destroyed = false;
  private unsubscribe: (() => void) | undefined;
  private refreshTimer: unknown;
  private pending: Map<string, PendingRequest> = new Map();
  private refreshInFlight: Promise<DreaminContextTokenClaims> | null = null;
  private http: GatewayHttpClient | null = null;
  private memoryKv: MemoryKvStore | null = null;
  private resizeObserver: { disconnect(): void } | null = null;
  private lastHeight = 0;

  public constructor(win: DreaminWindowLike, options: InitOptions) {
    this.win = win;
    this.location = options.location ?? win.location ?? {};
    this.doc = options.document ?? (win.document as NonNullable<InitOptions["document"]>);
    this.fetchFn = options.fetch ?? win.fetch;
    this.hostOrigin = options.hostOrigin ?? deriveHostOrigin(win, this.location);
    this.scheme = options.scheme ?? "dreamin:init";
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.refreshSkewMs = options.refreshSkewMs ?? DEFAULT_REFRESH_SKEW_MS;
    this.autoRefresh = options.autoRefresh ?? true;
    this.setTimeoutFn = options.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
    this.clearTimeoutFn = options.clearTimeout ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
    this.setIntervalFn = options.setInterval;
    this.clearIntervalFn = options.clearInterval;
    this.nowFn = options.now ?? (() => Date.now());
    this.context = {
      orgId: "",
      eventId: "",
      role: "",
      scopes: [],
      theme: {},
      settings: {},
    };
    this.http = new GatewayHttpClient({
      apiBaseUrl: options.apiBaseUrl,
      fetchFn: this.fetchFn,
      getToken: () => this.token,
      getEventId: () => this.context.eventId,
      getInstallId: () => this.installId,
    });
  }

  // -- lifecycle -----------------------------------------------------------

  /** Run the handshake (or the mock shortcut) and resolve with the handle. */
  public async start(options: InitOptions): Promise<DreaminExtension> {
    const mock = options.mock ?? isMockRequested(this.location);
    if (mock) {
      this.context = defaultMockContext(options.mockContext);
      this.token = createMockToken(this.context);
      this.memoryKv = new MemoryKvStore(options.mockKv);
      applyTheme(this.context.theme, this.doc);
      this.scheduleRefresh();
      return this.buildHandle(true);
    }
    this.unsubscribe = onBridgeMessage(this.win, (event) => this.onMessage(event));
    const payload = await this.waitForInit();
    this.applyInitPayload(payload);
    this.scheduleRefresh();
    this.observeResize();
    return this.buildHandle(false);
  }

  public destroy(): void {
    this.destroyed = true;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.refreshTimer !== undefined && this.refreshTimer !== null) {
      this.clearTimeoutFn(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    for (const pending of this.pending.values()) {
      this.clearTimeoutFn(pending.timer);
      pending.reject(new DreaminSdkError("DreaminHQ extension bridge was destroyed.", "destroyed"));
    }
    this.pending.clear();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    clearTheme(this.doc);
  }

  // -- handshake ------------------------------------------------------------

  private waitForInit(): Promise<Record<string, unknown>> {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = this.setTimeoutFn(() => {
        this.removeInitWaiter();
        reject(new DreaminHandshakeTimeoutError(this.timeoutMs));
      }, this.timeoutMs);
      const waiter = (payload: Record<string, unknown>) => {
        this.clearTimeoutFn(timer);
        this.removeInitWaiter();
        resolve(payload);
      };
      this.initWaiter = waiter;
      this.initWaiterReject = (error) => {
        this.clearTimeoutFn(timer);
        this.removeInitWaiter();
        reject(error);
      };
      // Announce readiness: the GD-32 host answers `dreamin:ready` with
      // the `dreamin:init` frame, including frames that loaded after the
      // host's first send.
      this.postToHost(buildEnvelope(DREAMIN_READY, undefined, { scheme: this.scheme }));
    });
  }

  private initWaiter: ((payload: Record<string, unknown>) => void) | null = null;
  private initWaiterReject: ((error: Error) => void) | null = null;

  private removeInitWaiter(): void {
    this.initWaiter = null;
    this.initWaiterReject = null;
  }

  private applyInitPayload(payload: Record<string, unknown>): void {
    const token = typeof payload.token === "string" ? payload.token : "";
    if (token) this.token = token;
    const installId = payload.installId ?? payload.install_id;
    if (typeof installId === "string" && installId) this.installId = installId;
    this.context = normaliseContext(payload, this.token);
    applyTheme(this.context.theme, this.doc);
  }

  /** Adopt a fresh token pushed by the host (`dreamin:token` / init). */
  private adoptToken(payload: Record<string, unknown>): void {
    const newToken = typeof payload.token === "string" ? payload.token : "";
    if (!newToken) return;
    this.token = newToken;
    this.applyInitPayload({ ...payload, token: newToken });
    this.scheduleRefresh();
  }

  private onMessage(event: BridgeMessageEvent): void {
    if (this.destroyed) return;
    // A sandboxed frame without allow-same-origin reports origin "null";
    // the GD-32 host validates senders by window identity plus entry
    // origin. Accept "null", the derived host origin, and empty (tests)
    // so the opaque-origin case still completes the handshake.
    if (
      this.hostOrigin !== "*" &&
      event.origin &&
      event.origin !== "null" &&
      event.origin !== this.hostOrigin
    ) {
      return;
    }
    const envelope = parseEnvelope(event.data);
    if (!envelope) return;
    const rawRecord = isRecordData(event.data) ? event.data : {};
    const payloadRecord = asRecord(envelope.payload ?? event.data);

    // Correlated replies: KV results carry `requestId`; envelope-style
    // hosts may echo `id` instead. The GD-32 host is authoritative for KV:
    // an `ok:false` reply is a hard failure (permission/quota), never a
    // silent fallback to direct fetch, because the host owns the token.
    const correlationId = envelope.requestId ?? envelope.id;
    if (correlationId && this.pending.has(correlationId)) {
      const pending = this.pending.get(correlationId);
      if (!pending) return;
      this.pending.delete(correlationId);
      this.clearTimeoutFn(pending.timer);
      const kvFields = isRecordData(envelope.payload) ? envelope.payload : rawRecord;
      if (envelope.error || kvFields.ok === false) {
        const message =
          typeof kvFields.error === "string" && kvFields.error
            ? kvFields.error
            : envelopeError(envelope)?.message ?? "DreaminHQ host returned an error.";
        pending.reject(new DreaminHostError(message, "host-error"));
      } else {
        pending.resolve(kvFields);
      }
      return;
    }

    if (envelope.type === DREAMIN_INIT) {
      const hostError = envelopeError(envelope);
      if (hostError) {
        if (this.initWaiter && this.initWaiterReject) {
          // Surface a host-side failure immediately instead of timing out.
          this.initWaiterReject(hostError);
        }
        return;
      }
      if (this.initWaiter) {
        this.initWaiter(payloadRecord);
        return;
      }
      // Late re-init (host rotated token / theme / settings).
      this.applyInitPayload(payloadRecord);
      this.scheduleRefresh();
      return;
    }

    if (envelope.type === DREAMIN_TOKEN) {
      const hostError = envelopeError(envelope);
      if (hostError) {
        this.tokenWaiterReject?.(hostError);
        return;
      }
      const token = typeof payloadRecord.token === "string" ? payloadRecord.token : "";
      if (token) {
        this.adoptToken(payloadRecord);
        // Wake a refreshToken() call waiting on this push (GD-32 host
        // replies without a request id).
        this.settleTokenWaiter(payloadRecord);
      }
      return;
    }

    if (envelope.type === DREAMIN_REFRESH_TOKEN) {
      const hostError = envelopeError(envelope);
      if (hostError) {
        this.tokenWaiterReject?.(hostError);
        return;
      }
      const token = typeof payloadRecord.token === "string" ? payloadRecord.token : "";
      if (token) {
        this.adoptToken(payloadRecord);
        this.settleTokenWaiter(payloadRecord);
      }
    }
  }

  // -- requests -------------------------------------------------------------

  private postToHost(envelope: ReturnType<typeof buildEnvelope>): void {
    const parent = this.win.parent;
    if (!parent || typeof parent.postMessage !== "function") return;
    try {
      parent.postMessage(envelope, this.hostOrigin);
    } catch {
      // Cross-origin / detached frames throw synchronously in some browsers.
    }
  }

  private requestHost<T>(type: string, payload: unknown): Promise<T> {
    const id = nextRequestId();
    return new Promise<T>((resolve, reject) => {
      const timer = this.setTimeoutFn(() => {
        this.pending.delete(id);
        reject(new DreaminSdkError(`DreaminHQ host did not answer ${type} within ${this.timeoutMs}ms.`, "host-timeout"));
      }, this.timeoutMs);
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject, timer });
      this.postToHost(buildEnvelope(type, payload, { id, scheme: this.scheme }));
    });
  }

  /**
   * Host-mediated KV round trip (GD-32). Resolves with the reply fields;
   * rejects with `DreaminHostError` when the host answers `ok:false`, and
   * with a `host-timeout` SDK error when the host never answers so the
   * caller can fall back to the HTTP gateway transport.
   */
  private async kvViaHost<T>(
    type: string,
    payload: Record<string, unknown>,
  ): Promise<T> {
    const reply = await this.requestHost<Record<string, unknown>>(type, payload);
    if (reply && reply.ok === false) {
      throw new DreaminHostError(
        typeof reply.error === "string" && reply.error ? reply.error : "DreaminHQ host returned an error.",
      );
    }
    return reply as T;
  }

  /**
   * Refresh the context token via the host bridge, falling back to HTTP.
   *
   * The GD-32 host answers `dreamin:refresh-token` with a flat
   * `dreamin:token` frame (no request id), so this posts the request and
   * waits for the next token push instead of expecting a correlated reply,
   * while still accepting a correlated reply from envelope-style hosts.
   */
  public async refreshToken(): Promise<DreaminContextTokenClaims> {
    if (this.refreshInFlight) return this.refreshInFlight;
    const run = async (): Promise<DreaminContextTokenClaims> => {
      if (this.memoryKv) {
        // Mock mode: re-issue a fresh unsigned mock token.
        this.token = createMockToken(this.context);
        const claims = decodeContextToken(this.token) ?? {};
        this.scheduleRefresh();
        return claims;
      }
      try {
        const payload = await this.requestTokenFromHost();
        if (payload && typeof payload.token === "string" && payload.token) {
          this.token = payload.token;
          this.applyInitPayload({ ...payload, token: payload.token });
          this.scheduleRefresh();
          return decodeContextToken(this.token) ?? (payload as DreaminContextTokenClaims);
        }
      } catch {
        // Fall through to the HTTP token endpoint below.
      }
      if (this.http && this.fetchFn) {
        const refreshed = await this.http.refreshContextToken();
        if (refreshed.token) {
          this.token = refreshed.token;
          this.applyInitPayload({ ...refreshed.claims, token: refreshed.token });
        }
        this.scheduleRefresh();
        return decodeContextToken(this.token) ?? (refreshed.claims as DreaminContextTokenClaims);
      }
      throw new DreaminSdkError("Could not refresh the DreaminHQ extension context token.", "token-refresh-failed");
    };
    this.refreshInFlight = run().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private requestTokenFromHost(): Promise<Record<string, unknown>> {
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = this.setTimeoutFn(() => {
        this.tokenWaiterResolve = null;
        this.tokenWaiterReject = null;
        reject(new DreaminSdkError(`DreaminHQ host did not answer ${DREAMIN_REFRESH_TOKEN} within ${this.timeoutMs}ms.`, "host-timeout"));
      }, this.timeoutMs);
      this.tokenWaiterResolve = (payload) => {
        this.clearTimeoutFn(timer);
        this.tokenWaiterResolve = null;
        this.tokenWaiterReject = null;
        resolve(payload);
      };
      this.tokenWaiterReject = (error) => {
        this.clearTimeoutFn(timer);
        this.tokenWaiterResolve = null;
        this.tokenWaiterReject = null;
        reject(error);
      };
      const id = nextRequestId();
      this.pending.set(id, {
        resolve: (value) => this.tokenWaiterResolve?.(value as Record<string, unknown>),
        reject: (error) => this.tokenWaiterReject?.(error),
        // No second timer: the outer timer above owns the deadline, and a
        // correlated `dreamin:token` reply clears it via the waiter.
        timer: 0,
      });
      this.postToHost(buildEnvelope(DREAMIN_REFRESH_TOKEN, {}, { id, scheme: this.scheme }));
    });
  }

  private tokenWaiterResolve: ((payload: Record<string, unknown>) => void) | null = null;
  private tokenWaiterReject: ((error: Error) => void) | null = null;

  /** Wake a pending token refresh when the host pushes `dreamin:token`. */
  private settleTokenWaiter(payload: Record<string, unknown>): boolean {
    if (!this.tokenWaiterResolve || !this.tokenWaiterReject) return false;
    this.tokenWaiterResolve(payload);
    return true;
  }

  private scheduleRefresh(): void {
    if (this.destroyed || !this.autoRefresh) return;
    if (this.refreshTimer !== undefined && this.refreshTimer !== null) {
      this.clearTimeoutFn(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    const expiresAt = tokenExpiresAtMs(this.token);
    const now = this.nowFn();
    let delay: number;
    if (expiresAt === null) {
      // Unknown expiry (opaque token): refresh well inside the 15 minute TTL.
      delay = 9 * 60_000;
    } else {
      delay = Math.max(0, expiresAt - this.refreshSkewMs - now);
      if (delay > 9 * 60_000) delay = 9 * 60_000;
    }
    this.refreshTimer = this.setTimeoutFn(() => {
      void this.refreshToken().catch(() => {
        // Retry once shortly; the next KV/API call will also surface expiry.
        this.refreshTimer = this.setTimeoutFn(() => void this.refreshToken().catch(() => undefined), REFRESH_RETRY_MS);
      });
    }, delay);
  }

  // -- resize ---------------------------------------------------------------

  private measureHeight(): number {
    const docEl = this.doc?.documentElement as
      | { scrollHeight?: number; clientHeight?: number }
      | undefined;
    const body = this.doc?.body as { scrollHeight?: number; offsetHeight?: number } | undefined;
    return Math.max(
      docEl?.scrollHeight ?? 0,
      docEl?.clientHeight ?? 0,
      body?.scrollHeight ?? 0,
      body?.offsetHeight ?? 0,
    );
  }

  public resize(height?: number): void {
    if (this.destroyed) return;
    const measured = typeof height === "number" && Number.isFinite(height) ? Math.round(height) : this.measureHeight();
    if (measured <= 0) return;
    if (measured === this.lastHeight) return;
    this.lastHeight = measured;
    this.postToHost(buildEnvelope(DREAMIN_RESIZE, { height: measured }, { scheme: this.scheme }));
  }

  private observeResize(): void {
    const RO = (globalThis as { ResizeObserver?: unknown }).ResizeObserver as
      | (new (cb: () => void) => { observe(t: unknown): void; disconnect(): void })
      | undefined;
    const target = (this.doc?.body ?? this.doc?.documentElement) as unknown;
    if (!RO || !target) return;
    try {
      const observer = new RO(() => this.resize());
      observer.observe(target);
      this.resizeObserver = observer;
    } catch {
      // ResizeObserver is a progressive enhancement only.
    }
    // Fallback poll keeps height correct in iframes without ResizeObserver.
    if (this.setIntervalFn && this.clearIntervalFn) {
      const handle = this.setIntervalFn(() => this.resize(), 500);
      const original = this.resizeObserver;
      this.resizeObserver = {
        disconnect: () => {
          original?.disconnect();
          this.clearIntervalFn?.(handle);
        },
      };
    }
  }

  // -- handle ---------------------------------------------------------------

  private buildHandle(isMock: boolean): DreaminExtension {
    const session = this;
    const kv: DreaminKv = {
      async get<T = unknown>(key: string): Promise<T | null> {
        session.assertFresh();
        if (session.memoryKv) return session.memoryKv.get<T>(key);
        try {
          const result = await session.kvViaHost<Record<string, unknown>>("dreamin:kv:get", { key });
          return ("value" in result ? result.value : result) as T | null;
        } catch (error) {
          // A host `ok:false` (permission/quota/not-found) is authoritative:
          // rethrow instead of masking it with a direct fetch.
          if (error instanceof DreaminHostError) throw error;
          if (session.http) {
            const value = await session.http.kvGet(key);
            return value as T | null;
          }
          throw error;
        }
      },
      async set(key: string, value: unknown): Promise<void> {
        session.assertFresh();
        if (session.memoryKv) {
          session.memoryKv.set(key, value);
          return;
        }
        try {
          await session.kvViaHost<unknown>("dreamin:kv:set", { key, value });
        } catch (error) {
          if (error instanceof DreaminHostError) throw error;
          if (session.http) {
            await session.http.kvSet(key, value);
            return;
          }
          throw error;
        }
      },
      async list(prefix?: string): Promise<Array<{ key: string; value: unknown }>> {
        session.assertFresh();
        if (session.memoryKv) return session.memoryKv.list(prefix ?? "");
        try {
          const result = await session.kvViaHost<Record<string, unknown>>("dreamin:kv:list", { prefix: prefix ?? "" });
          return normaliseKvList(result);
        } catch (error) {
          if (error instanceof DreaminHostError) throw error;
          if (session.http) return session.http.kvList(prefix);
          throw error;
        }
      },
      async delete(key: string): Promise<void> {
        session.assertFresh();
        if (session.memoryKv) {
          session.memoryKv.delete(key);
          return;
        }
        try {
          await session.kvViaHost<unknown>("dreamin:kv:delete", { key });
        } catch (error) {
          if (error instanceof DreaminHostError) throw error;
          if (session.http) {
            await session.http.kvDelete(key);
            return;
          }
          throw error;
        }
      },
    };

    const api: DreaminApi = {
      async getEvent() {
        session.assertFresh();
        return session.callApi("dreamin:api:getEvent", () => session.http!.getEvent()) as Promise<never>;
      },
      async getSchedule() {
        session.assertFresh();
        return session.callApi("dreamin:api:getSchedule", () => session.http!.getSchedule()) as Promise<never>;
      },
      async getSpeakers() {
        session.assertFresh();
        return session.callApi("dreamin:api:getSpeakers", () => session.http!.getSpeakers()) as Promise<never>;
      },
      async getMe() {
        session.assertFresh();
        return session.callApi("dreamin:api:getMe", () => session.http!.getMe()) as Promise<never>;
      },
      async awardPoints(reason: string, points: number) {
        session.assertFresh();
        return session.callApi("dreamin:api:awardPoints", () => session.http!.awardPoints(reason, points), { reason, points }) as Promise<never>;
      },
    };

    const ui = {
      toast(message: string): void {
        if (session.destroyed) return;
        // GD-32 host reads flat `data.message` / `data.tone`.
        session.postToHost(buildEnvelope(DREAMIN_TOAST, { message }, { scheme: session.scheme }));
      },
      navigate(path: string): void {
        if (session.destroyed) return;
        session.postToHost(buildEnvelope(DREAMIN_NAVIGATE, { path }, { scheme: session.scheme }));
      },
      resize(height?: number): void {
        session.resize(height);
      },
    };

    const handle: DreaminExtension = {
      get context() {
        return session.context;
      },
      kv,
      api,
      ui,
      token: session.token,
      isMock,
      refreshToken: () => session.refreshToken(),
      destroy: () => session.destroy(),
    };
    // Keep `token` live when the session re-issues.
    Object.defineProperty(handle, "token", {
      get: () => session.token,
      enumerable: true,
    });
    return handle;
  }

  private assertFresh(): void {
    assertTokenFresh(this.token, this.nowFn(), Boolean(this.memoryKv));
  }

  private async callApi(
    type: string,
    httpCall: () => Promise<unknown>,
    payload: Record<string, unknown> = {},
  ): Promise<unknown> {
    try {
      const reply = await this.requestHost<unknown>(type, payload);
      // Host-proxied gateway replies are `{ ok: true, data: <result> }`.
      if (reply && typeof reply === "object" && !Array.isArray(reply)) {
        const record = reply as Record<string, unknown>;
        if (record.ok === true && "data" in record) return record.data;
      }
      return reply;
    } catch (error) {
      if (error instanceof DreaminHostError && error.code === "unsupported") throw error;
      if (this.http && this.fetchFn) return httpCall();
      throw error;
    }
  }
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Alias kept for the message handler (flat GD-32 frames). */
const isRecordData = isRecordValue;

function normaliseKvList(result: unknown): Array<{ key: string; value: unknown }> {
  if (Array.isArray(result)) {
    return result
      .filter((item): item is Record<string, unknown> => isRecordValue(item))
      .map((item) => ({ key: String(item.key ?? ""), value: "value" in item ? item.value : item }));
  }
  if (isRecordValue(result)) {
    const items = (result.items ?? result.data ?? result.entries) as unknown;
    if (Array.isArray(items)) return normaliseKvList(items);
  }
  return [];
}

/**
 * Initialise the DreaminHQ extension bridge.
 *
 * Resolves once the host sends `dreamin:init` (or immediately in mock mode:
 * `?dreamin_mock=1`, or `{ mock: true }`). Rejects with
 * `DreaminHandshakeTimeoutError` when no host answers in time.
 */
export async function initDreaminExtension(options: InitOptions = {}): Promise<DreaminExtension> {
  const win = (options.window ?? (globalThis as { window?: DreaminWindowLike }).window ?? (globalThis as unknown as DreaminWindowLike)) as DreaminWindowLike;
  const session = new ExtensionSession(win, options);
  return session.start(options);
}

/** Convenience: theme tokens currently injected (or the defaults). */
export function getThemeTokens(theme?: DreaminTheme): { paper: string; ink: string; accent: string } {
  return {
    paper: theme?.paper ?? "#F4F7FB",
    ink: theme?.ink ?? "#0B1F33",
    accent: theme?.accent ?? "#005FB5",
  };
}
