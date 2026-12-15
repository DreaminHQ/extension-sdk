import { describe, expect, it, vi } from "vitest";
import { DreaminHandshakeTimeoutError } from "../src/errors.js";
import { initDreaminExtension } from "../src/index.js";
import { createMockToken, defaultMockContext } from "../src/mock.js";
import type { DreaminWindowLike } from "../src/types.js";

interface FakeWindow {
  win: DreaminWindowLike;
  listeners: Map<string, Array<(e: unknown) => void>>;
  posted: Array<{ message: unknown; targetOrigin: string }>;
  emit(data: unknown, origin?: string): void;
  styleProps: Map<string, string>;
}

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

function makeWindow(opts: { withFetch?: boolean } = {}): FakeWindow {
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const posted: Array<{ message: unknown; targetOrigin: string }> = [];
  const style = fakeStyle();
  const docEl = { style, scrollHeight: 320, clientHeight: 320 } as unknown as HTMLElement;
  const body = { scrollHeight: 320, offsetHeight: 320, style: fakeStyle() } as unknown as HTMLElement;
  const win: DreaminWindowLike = {
    location: { search: "", origin: "https://ext.pages.dev", href: "https://ext.pages.dev/index.html" },
    document: {
      referrer: "https://portal.dreaminhq.example/organizer",
      documentElement: docEl as never,
      body: body as never,
    },
    parent: {
      postMessage(message: unknown, targetOrigin: string) {
        posted.push({ message, targetOrigin });
      },
    },
    addEventListener(type: string, listener: (e: unknown) => void) {
      const arr = listeners.get(type) ?? [];
      arr.push(listener);
      listeners.set(type, arr);
    },
    removeEventListener(type: string, listener: (e: unknown) => void) {
      const arr = listeners.get(type) ?? [];
      listeners.set(
        type,
        arr.filter((l) => l !== listener),
      );
    },
    ...(opts.withFetch ? { fetch: vi.fn(async () => new Response("{}", { status: 200 })) as typeof fetch } : {}),
  } as DreaminWindowLike;
  return {
    win,
    listeners,
    posted,
    styleProps: style.props,
    emit(data: unknown, origin = "https://portal.dreaminhq.example") {
      for (const listener of listeners.get("message") ?? []) {
        listener({ data, origin });
      }
    },
  };
}

const timers = () => {
  let seq = 0;
  const scheduled = new Map<number, { fn: () => void; ms: number }>();
  return {
    scheduled,
    setTimeout(fn: () => void, ms: number) {
      const id = ++seq;
      scheduled.set(id, { fn, ms });
      return id;
    },
    clearTimeout(handle: unknown) {
      scheduled.delete(handle as number);
    },
    fireAll() {
      for (const { fn } of [...scheduled.values()]) fn();
    },
    delays() {
      return [...scheduled.values()].map((t) => t.ms);
    },
  };
};

describe("handshake", () => {
  it("sends dreamin:ready first so the GD-32 host answers with init", async () => {
    const fake = makeWindow();
    const t = timers();
    const token = createMockToken(defaultMockContext({ eventId: "evt_live" }));
    const promise = initDreaminExtension({
      window: fake.win,
      setTimeout: t.setTimeout,
      clearTimeout: t.clearTimeout,
      timeoutMs: 4000,
    });
    const first = fake.posted[0]?.message as { type: string };
    expect(first.type).toBe("dreamin:ready");
    fake.emit({ type: "dreamin:init", payload: { token, eventId: "evt_live" } });
    const dhq = await promise;
    expect(dhq.context.eventId).toBe("evt_live");
    dhq.destroy();
  });

  it("resolves with the GD-32 host init shape (context nested, flat token)", async () => {
    const fake = makeWindow();
    const t = timers();
    const token = createMockToken(defaultMockContext({ eventId: "evt_gd32" }));
    const promise = initDreaminExtension({
      window: fake.win,
      setTimeout: t.setTimeout,
      clearTimeout: t.clearTimeout,
      timeoutMs: 4000,
    });
    // Exact shape ExtensionHost.sendInit posts.
    fake.emit({
      type: "dreamin:init",
      token,
      context: {
        orgId: "org_gd32",
        eventId: "evt_gd32",
        role: "editor",
        scopes: ["event:read", "kv:read"],
        settings: { venueCity: "Karachi" },
        theme: { paper: "#F4F7FB", surface: "#FFFFFF", ink: "#0B1F33", accent: "#005FB5" },
      },
      eventId: "evt_gd32",
      orgId: "org_gd32",
      role: "editor",
      scopes: ["event:read", "kv:read"],
      settings: { venueCity: "Karachi" },
      theme: { paper: "#F4F7FB", surface: "#FFFFFF", ink: "#0B1F33", accent: "#005FB5" },
    });
    const dhq = await promise;
    expect(dhq.context.eventId).toBe("evt_gd32");
    expect(dhq.context.orgId).toBe("org_gd32");
    expect(dhq.context.settings.venueCity).toBe("Karachi");
    expect(dhq.token).toBe(token);
    expect(fake.styleProps.get("--dhq-surface")).toBe("#FFFFFF");
    dhq.destroy();
  });

  it("resolves with the normalised host context on dreamin:init", async () => {
    const fake = makeWindow();
    const t = timers();
    const ctx = defaultMockContext({ eventId: "evt_live" });
    const token = createMockToken(ctx);
    const promise = initDreaminExtension({
      window: fake.win,
      setTimeout: t.setTimeout,
      clearTimeout: t.clearTimeout,
      timeoutMs: 4000,
    });
    fake.emit({
      type: "dreamin:init",
      payload: {
        token,
        eventId: "evt_live",
        orgId: "org_live",
        role: "editor",
        scopes: ["event:read", "kv:read", "kv:write"],
        theme: { paper: "#FFFFFF", ink: "#111111", accent: "#005FB5" },
        settings: { venueCity: "Lahore" },
      },
    });
    const dhq = await promise;
    expect(dhq.isMock).toBe(false);
    expect(dhq.context.eventId).toBe("evt_live");
    expect(dhq.context.orgId).toBe("org_live");
    expect(dhq.context.role).toBe("editor");
    expect(dhq.context.settings.venueCity).toBe("Lahore");
    expect(dhq.token).toBe(token);
    expect(fake.styleProps.get("--dhq-paper")).toBe("#FFFFFF");
    expect(fake.styleProps.get("--dhq-accent")).toBe("#005FB5");
    dhq.destroy();
  });

  it("rejects with a timeout error when no host answers", async () => {
    const fake = makeWindow();
    const t = timers();
    const promise = initDreaminExtension({
      window: fake.win,
      setTimeout: t.setTimeout,
      clearTimeout: t.clearTimeout,
      timeoutMs: 3000,
    });
    const expectation = expect(promise).rejects.toBeInstanceOf(DreaminHandshakeTimeoutError);
    t.fireAll();
    await expectation;
  });

  it("ignores messages from a foreign origin", async () => {
    const fake = makeWindow();
    const t = timers();
    const promise = initDreaminExtension({
      window: fake.win,
      setTimeout: t.setTimeout,
      clearTimeout: t.clearTimeout,
      timeoutMs: 3000,
    });
    fake.emit({ type: "dreamin:init", payload: { eventId: "evt_evil" } }, "https://evil.example");
    let settled = false;
    void promise.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await Promise.resolve();
    expect(settled).toBe(false);
    fake.emit({ type: "dreamin:init", payload: { eventId: "evt_good", orgId: "org_good" } });
    const dhq = await promise;
    expect(dhq.context.eventId).toBe("evt_good");
    dhq.destroy();
  });

  it("posts resize and toast frames to the host origin", async () => {
    const fake = makeWindow();
    const dhq = await initDreaminExtension({ window: fake.win, mock: true, autoRefresh: false });
    const before = fake.posted.length;
    dhq.ui.resize(240);
    dhq.ui.toast("Saved");
    const frames = fake.posted.slice(before);
    expect(frames).toHaveLength(2);
    expect((frames[0]?.message as { type: string }).type).toBe("dreamin:resize");
    expect((frames[0]?.message as { height: number }).height).toBe(240);
    expect((frames[1]?.message as { type: string }).type).toBe("dreamin:toast");
    expect((frames[1]?.message as { message: string }).message).toBe("Saved");
    expect(frames[0]?.targetOrigin).toBe("https://portal.dreaminhq.example");
    dhq.destroy();
  });
});
