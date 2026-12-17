import { DreaminApiError } from "./errors.js";

/**
 * Direct-fetch transport for the scoped extension gateway (GD-31).
 *
 * Endpoints are exactly those in the spec:
 *
 * - `GET / PUT / DELETE /api/ext/kv/:key`, `GET /api/ext/kv?prefix=`
 * - context token refresh `POST /api/events/:eventId/extensions/:installId/context-token`
 *
 * The host `ExtensionFrame` sits in the middle of the sandboxed iframe, so
 * the SDK can either proxy calls through `postMessage` (when the host
 * supports it) or call the gateway directly with the scoped context token.
 * Both transports are implemented here, and the public API wrappers in
 * `index.ts` prefer the proxy and fall back to fetch.
 */

export interface HttpTransportOptions {
  apiBaseUrl?: string;
  fetchFn?: typeof fetch;
  getToken: () => string;
  getEventId: () => string;
  getInstallId?: () => string | undefined;
}

function joinUrl(base: string | undefined, path: string): string {
  if (!base) return path;
  return `${base.replace(/\/+$/u, "")}${path.startsWith("/") ? path : `/${path}`}`;
}

async function requestJson(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  token: string,
): Promise<unknown> {
  const headers: Record<string, string> = {
    accept: "application/json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
  const response = await fetchFn(url, { ...init, headers: { ...headers, ...((init.headers as Record<string, string>) ?? {}) } });
  if (!response.ok) {
    let detail = "";
    try {
      const body = (await response.json()) as { error?: string; message?: string } | null;
      detail = body?.message ?? body?.error ?? "";
    } catch {
      detail = "";
    }
    throw new DreaminApiError(
      detail || `DreaminHQ gateway request failed with status ${response.status}.`,
      response.status,
    );
  }
  if (response.status === 204) return null;
  const text = await response.text().catch(() => "");
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function unwrapValue(body: unknown): unknown {
  if (body && typeof body === "object" && !Array.isArray(body)) {
    const rec = body as Record<string, unknown>;
    if ("value" in rec) return rec.value;
    if ("data" in rec) return rec.data;
  }
  return body ?? null;
}

function unwrapList(body: unknown): Array<{ key: string; value: unknown }> {
  if (Array.isArray(body)) {
    return body
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item) => ({
        key: String(item.key ?? ""),
        value: "value" in item ? item.value : item,
      }));
  }
  if (body && typeof body === "object") {
    const rec = body as Record<string, unknown>;
    const items = rec.items ?? rec.data ?? rec.entries;
    if (Array.isArray(items)) return unwrapList(items);
  }
  return [];
}

/** HTTP client bound to the current context token. */
export class GatewayHttpClient {
  private readonly opts: HttpTransportOptions;

  public constructor(opts: HttpTransportOptions) {
    this.opts = opts;
  }

  private get fetchFn(): typeof fetch {
    const fn = this.opts.fetchFn ?? (globalThis as { fetch?: typeof fetch }).fetch;
    if (!fn) throw new DreaminApiError("No fetch implementation is available.", 0);
    return fn;
  }

  private url(path: string): string {
    return joinUrl(this.opts.apiBaseUrl, path);
  }

  public async kvGet(key: string): Promise<unknown> {
    const body = await requestJson(
      this.fetchFn,
      this.url(`/api/ext/kv/${encodeURIComponent(key)}`),
      { method: "GET" },
      this.opts.getToken(),
    );
    return unwrapValue(body);
  }

  public async kvSet(key: string, value: unknown): Promise<void> {
    await requestJson(
      this.fetchFn,
      this.url(`/api/ext/kv/${encodeURIComponent(key)}`),
      {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ value }),
      },
      this.opts.getToken(),
    );
  }

  public async kvList(prefix?: string): Promise<Array<{ key: string; value: unknown }>> {
    const query = prefix ? `?prefix=${encodeURIComponent(prefix)}` : "";
    const body = await requestJson(
      this.fetchFn,
      this.url(`/api/ext/kv${query}`),
      { method: "GET" },
      this.opts.getToken(),
    );
    return unwrapList(body);
  }

  public async kvDelete(key: string): Promise<void> {
    await requestJson(
      this.fetchFn,
      this.url(`/api/ext/kv/${encodeURIComponent(key)}`),
      { method: "DELETE" },
      this.opts.getToken(),
    );
  }

  public async getEvent(): Promise<unknown> {
    return requestJson(
      this.fetchFn,
      this.url(`/api/ext/event`),
      { method: "GET" },
      this.opts.getToken(),
    );
  }

  public async getSchedule(): Promise<unknown> {
    return requestJson(
      this.fetchFn,
      this.url(`/api/ext/schedule`),
      { method: "GET" },
      this.opts.getToken(),
    );
  }

  public async getSpeakers(): Promise<unknown> {
    return requestJson(
      this.fetchFn,
      this.url(`/api/ext/speakers`),
      { method: "GET" },
      this.opts.getToken(),
    );
  }

  public async getMe(): Promise<unknown> {
    return requestJson(
      this.fetchFn,
      this.url(`/api/ext/me`),
      { method: "GET" },
      this.opts.getToken(),
    );
  }

  public async awardPoints(reason: string, points: number): Promise<unknown> {
    return requestJson(
      this.fetchFn,
      this.url(`/api/ext/points`),
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ reason, points }),
      },
      this.opts.getToken(),
    );
  }

  /** Mint a fresh context token via the GD-31 token endpoint. */
  public async refreshContextToken(): Promise<{ token: string; claims: Record<string, unknown> }> {
    const eventId = this.opts.getEventId();
    const installId = this.opts.getInstallId?.();
    const path = installId
      ? `/api/events/${encodeURIComponent(eventId)}/extensions/${encodeURIComponent(installId)}/context-token`
      : `/api/events/${encodeURIComponent(eventId)}/context-token`;
    const body = await requestJson(this.fetchFn, this.url(path), { method: "POST" }, this.opts.getToken());
    const rec = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const token = String(rec.token ?? rec.contextToken ?? rec.accessToken ?? "");
    return { token, claims: rec };
  }
}
