import { DreaminHostError } from "./errors.js";
import type { DreaminLocationLike, DreaminWindowLike } from "./types.js";

/**
 * postMessage bridge between the extension iframe and the DreaminHQ host.
 *
 * Message names are the contract from section 3 (GD-32 / GD-33) and the
 * host implementation in `apps/portal/src/extensions/ExtensionHost.tsx`:
 *
 * - host -> extension: `dreamin:init`, `dreamin:kv:result`, `dreamin:token`
 * - extension -> host: `dreamin:ready`, `dreamin:resize`, `dreamin:toast`,
 *   `dreamin:refresh-token`, `dreamin:kv:get|set|list|delete`,
 *   `dreamin:navigate`
 *
 * Outgoing frames are flat (`{ type, ...fields }`) to match the host
 * parser, which reads `data.height`, `data.message`, `data.key` etc.
 * directly. Incoming `dreamin:init` payloads may be flat, nested under
 * `payload` / `data`, or carry the context under a `context` key; the
 * session normalises all three without inventing new message names.
 */

export const SDK_MESSAGE_SOURCE = "dreamin-extension-sdk";
export const DREAMIN_INIT = "dreamin:init";
export const DREAMIN_READY = "dreamin:ready";
export const DREAMIN_RESIZE = "dreamin:resize";
export const DREAMIN_TOAST = "dreamin:toast";
export const DREAMIN_REFRESH_TOKEN = "dreamin:refresh-token";
export const DREAMIN_TOKEN = "dreamin:token";
export const DREAMIN_KV_RESULT = "dreamin:kv:result";
export const DREAMIN_NAVIGATE = "dreamin:navigate";

/** Envelope carried by every bridge message. */
export interface BridgeEnvelope {
  type: string;
  scheme?: string;
  source?: string;
  id?: string;
  /** GD-32 host correlates KV replies with `requestId` (kept alongside `id`). */
  requestId?: string;
  /** Flat fields the GD-32 host reads directly (height, key, token, ...). */
  fields: Record<string, unknown>;
  payload?: unknown;
  error?: { message?: string; code?: string } | string;
}

/** Raw `MessageEvent`-like shape the bridge listens for. */
export interface BridgeMessageEvent {
  data?: unknown;
  origin?: string;
  source?: unknown;
}

let idCounter = 0;

/** Create a unique request id (no dependency on `crypto.randomUUID`). */
export function nextRequestId(): string {
  idCounter = (idCounter + 1) % Number.MAX_SAFE_INTEGER;
  const random =
    globalThis.crypto && typeof globalThis.crypto.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now().toString(36)}-${idCounter.toString(36)}`;
  return `dhq-${random}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * Parse a raw `postMessage` payload into an envelope. Returns `null` for
 * anything that is not a Dreamin bridge frame so unrelated host traffic
 * (for example embed widgets) is ignored.
 */
export function parseEnvelope(data: unknown): BridgeEnvelope | null {
  if (!isRecord(data)) return null;
  const type = typeof data.type === "string" ? data.type : undefined;
  if (!type) return null;
  const isDreamin =
    type.startsWith("dreamin:") ||
    data.source === SDK_MESSAGE_SOURCE ||
    typeof data.scheme === "string";
  if (!isDreamin) return null;
  const { type: _t, scheme, source, id, requestId, payload, error, ...fields } = data;
  const envelope: BridgeEnvelope = { type, fields };
  if (typeof scheme === "string") envelope.scheme = scheme;
  if (typeof source === "string") envelope.source = source;
  if (typeof id === "string") envelope.id = id;
  if (typeof requestId === "string") envelope.requestId = requestId;
  if ("payload" in data) envelope.payload = payload;
  if ("error" in data) envelope.error = error as BridgeEnvelope["error"];
  return envelope;
}

/**
 * Build an outgoing bridge frame. The GD-32 host reads flat fields
 * (`data.height`, `data.message`, `data.key`), so `payload` is spread onto
 * the frame next to `type` instead of nested under a `payload` key. When
 * `extra.id` is given it is also echoed as `requestId`, which the host
 * copies onto its `dreamin:kv:result` reply for correlation.
 */
export function buildEnvelope(
  type: string,
  payload?: unknown,
  extra: { scheme?: string; id?: string } = {},
): Record<string, unknown> {
  const frame: Record<string, unknown> = { type, source: SDK_MESSAGE_SOURCE };
  if (extra.scheme && extra.scheme !== "dreamin:init") frame.scheme = extra.scheme;
  if (extra.id) {
    frame.id = extra.id;
    frame.requestId = extra.id;
  }
  if (isRecord(payload)) Object.assign(frame, payload);
  else if (payload !== undefined) frame.payload = payload;
  return frame;
}

/** Extract the host error message from an envelope, if present. */
export function envelopeError(envelope: BridgeEnvelope): DreaminHostError | null {
  const raw = envelope.error;
  if (!raw) return null;
  if (typeof raw === "string") return new DreaminHostError(raw);
  const message = typeof raw.message === "string" && raw.message ? raw.message : "DreaminHQ host returned an error.";
  const code = typeof raw.code === "string" && raw.code ? raw.code : "host-error";
  return new DreaminHostError(message, code);
}

/**
 * Coerce any host payload into a record. Handles the pass-through shapes
 * hosts commonly use (`{ payload }`, `{ data }`, the payload itself, and
 * stringified JSON) without inventing new message names.
 */
export function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return asRecord(parsed);
    } catch {
      return {};
    }
  }
  if (!isRecord(value)) return {};
  if (isRecord(value.payload)) return value.payload;
  if (isRecord(value.data)) return value.data;
  // The GD-32 host puts the real context under `context` on dreamin:init;
  // merge it with the flat top-level fields (token, eventId, ...) so
  // neither copy is lost. Top-level fields win on conflict.
  if (isRecord(value.context)) return { ...value.context, ...value };
  return value;
}

/** Origin of the host portal frame, derived from the referrer. */
export function deriveHostOrigin(
  win: DreaminWindowLike,
  location?: DreaminLocationLike,
): string {
  const doc = win.document as { referrer?: string } | undefined;
  const candidates = [doc?.referrer, location?.href];
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.origin && url.origin !== "null") return url.origin;
    } catch {
      // Not an absolute URL; keep looking.
    }
  }
  const locOrigin = location?.origin;
  if (locOrigin && locOrigin !== "null") return locOrigin;
  return "*";
}

/** Attach a window `message` listener and return an unsubscribe function. */
export function onBridgeMessage(
  win: DreaminWindowLike,
  handler: (event: BridgeMessageEvent) => void,
): () => void {
  const listener = (event: unknown) => handler(event as BridgeMessageEvent);
  if (typeof win.addEventListener === "function") {
    win.addEventListener("message", listener);
    return () => win.removeEventListener?.("message", listener);
  }
  const w = win as unknown as {
    addEventListener?: (t: string, l: (e: unknown) => void) => void;
    removeEventListener?: (t: string, l: (e: unknown) => void) => void;
  };
  w.addEventListener?.("message", listener);
  return () => w.removeEventListener?.("message", listener);
}
