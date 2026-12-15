import { describe, expect, it } from "vitest";
import {
  asRecord,
  buildEnvelope,
  DREAMIN_INIT,
  DREAMIN_KV_RESULT,
  DREAMIN_READY,
  DREAMIN_RESIZE,
  DREAMIN_TOAST,
  DREAMIN_TOKEN,
  envelopeError,
  nextRequestId,
  parseEnvelope,
  SDK_MESSAGE_SOURCE,
} from "../src/bridge.js";

describe("bridge envelope", () => {
  it("builds flat frames with the SDK source marker (GD-32 host shape)", () => {
    const frame = buildEnvelope(DREAMIN_TOAST, { message: "hi" }, { id: "1" });
    expect(frame.type).toBe("dreamin:toast");
    expect(frame.source).toBe(SDK_MESSAGE_SOURCE);
    expect(frame.message).toBe("hi");
    expect(frame.requestId).toBe("1");
    expect(frame.id).toBe("1");
    // Ready / toast / resize frames must not carry a nested payload.
    expect(frame.payload).toBeUndefined();
  });

  it("omits the default scheme from outgoing frames", () => {
    const frame = buildEnvelope(DREAMIN_READY, undefined, { scheme: "dreamin:init" });
    expect(frame.type).toBe(DREAMIN_READY);
    expect(frame.scheme).toBeUndefined();
  });

  it("parses host init frames and ignores unrelated traffic", () => {
    expect(parseEnvelope({ type: "dreamin:init", payload: { eventId: "e1" } })?.type).toBe(DREAMIN_INIT);
    expect(parseEnvelope({ type: "click" })).toBeNull();
    expect(parseEnvelope("hello")).toBeNull();
    expect(parseEnvelope(null)).toBeNull();
  });

  it("normalises payload / data / context wrappers", () => {
    expect(asRecord({ payload: { a: 1 } })).toEqual({ a: 1 });
    expect(asRecord({ data: { b: 2 } })).toEqual({ b: 2 });
    expect(asRecord('{"d":4}')).toEqual({ d: 4 });
    expect(asRecord(42)).toEqual({});
    // GD-32 host: context nested, token/flat fields at top level.
    const merged = asRecord({
      type: "dreamin:init",
      token: "tok",
      context: { eventId: "e1", theme: { paper: "#fff" } },
    });
    expect(merged.token).toBe("tok");
    expect(merged.eventId).toBe("e1");
    expect(merged.theme).toEqual({ paper: "#fff" });
  });

  it("recognises the GD-32 reply/token frame types", () => {
    expect(parseEnvelope({ type: "dreamin:kv:result", requestId: "r1", ok: true })?.requestId).toBe("r1");
    expect(parseEnvelope({ type: "dreamin:token", token: "t" })?.type).toBe(DREAMIN_TOKEN);
    expect(parseEnvelope({ type: "dreamin:ready" })?.type).toBe("dreamin:ready");
    expect(DREAMIN_KV_RESULT).toBe("dreamin:kv:result");
  });

  it("surfaces host errors", () => {
    expect(envelopeError({ type: DREAMIN_RESIZE })).toBeNull();
    const err = envelopeError({ type: DREAMIN_RESIZE, error: { message: "boom", code: "unsupported" } });
    expect(err?.message).toBe("boom");
    expect(err?.code).toBe("unsupported");
  });

  it("generates unique request ids", () => {
    const ids = new Set([nextRequestId(), nextRequestId(), nextRequestId()]);
    expect(ids.size).toBe(3);
  });
});
