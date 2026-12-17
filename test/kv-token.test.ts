import { describe, expect, it, vi } from "vitest";
import { DreaminSdkError } from "../src/errors.js";
import { initDreaminExtension } from "../src/index.js";
import { createMockToken, defaultMockContext } from "../src/mock.js";
import type { DreaminWindowLike } from "../src/types.js";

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

interface FakeWindow {
  win: DreaminWindowLike;
  emit(data: unknown): void;
  fetchCalls: Array<{ url: string; init: RequestInit }>;
  posted: Array<Record<string, unknown>>;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/**
 * Fake extension window whose parent never answers postMessage, so every
 * bridge request times out quickly and the SDK falls back to the HTTP
 * gateway transport (the GD-31 endpoints).
 */
function makeWindow(handler: (url: string, init: RequestInit) => Response): FakeWindow {
  const listeners = new Map<string, Array<(e: unknown) => void>>();
  const posted: Array<Record<string, unknown>> = [];
  const fetchCalls: Array<{ url: string; init: RequestInit }> = [];
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    fetchCalls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  });
  const win: DreaminWindowLike = {
    location: { search: "", origin: "https://ext.pages.dev", href: "https://ext.pages.dev/index.html" },
    document: {
      referrer: "https://portal.dreaminhq.example/organizer",
      documentElement: { style: fakeStyle(), scrollHeight: 200 } as never,
      body: { scrollHeight: 200, offsetHeight: 200 } as never,
    },
    parent: {
      postMessage(message: unknown) {
        if (message && typeof message === "object") posted.push(message as Record<string, unknown>);
      },
    },
    fetch: fetchMock as unknown as typeof fetch,
    addEventListener(type: string, listener: (e: unknown) => void) {
      const arr = listeners.get(type) ?? [];
      arr.push(listener);
      listeners.set(type, arr);
    },
    removeEventListener(type: string, listener: (e: unknown) => void) {
      const arr = listeners.get(type) ?? [];
      listeners.set(type, arr.filter((l) => l !== listener));
    },
  } as DreaminWindowLike;
  return {
    win,
    fetchCalls,
    posted,
    emit(data: unknown) {
      for (const listener of listeners.get("message") ?? []) {
        listener({ data, origin: "https://portal.dreaminhq.example" });
      }
    },
  };
}

function initPayload(token: string): Record<string, unknown> {
  return {
    type: "dreamin:init",
    payload: {
      token,
      eventId: "evt_1",
      orgId: "org_1",
      role: "editor",
      scopes: ["event:read", "kv:read", "kv:write"],
      theme: { paper: "#FFFFFF" },
      settings: {},
    },
  };
}

describe("KV: mock mode", () => {
  it("round-trips get/set/list/delete in memory", async () => {
    const fake = makeWindow(() => jsonResponse({}));
    const dhq = await initDreaminExtension({ window: fake.win, mock: true, autoRefresh: false });
    expect(dhq.isMock).toBe(true);
    expect(await dhq.kv.get("missing")).toBeNull();
    await dhq.kv.set("ride:1", { from: "A" });
    await dhq.kv.set("ride:2", { from: "B" });
    await dhq.kv.set("other", 42);
    expect(await dhq.kv.get("ride:1")).toEqual({ from: "A" });
    expect(await dhq.kv.list("ride:")).toEqual([
      { key: "ride:1", value: { from: "A" } },
      { key: "ride:2", value: { from: "B" } },
    ]);
    await dhq.kv.delete("ride:1");
    expect(await dhq.kv.get("ride:1")).toBeNull();
    expect(fake.fetchCalls).toHaveLength(0);
    dhq.destroy();
  });
});

describe("KV: HTTP gateway fallback", () => {
  it("hits GET/PUT/DELETE /api/ext/kv/:key and GET /api/ext/kv with the bearer token", async () => {
    const store = new Map<string, unknown>([["seed", { hello: "world" }]]);
    const fake = makeWindow((url, init) => {
      const method = init.method ?? "GET";
      if (method === "PUT") {
        const body = JSON.parse(String(init.body ?? "{}")) as { value: unknown };
        store.set(decodeURIComponent(url.split("/kv/")[1] ?? ""), body.value);
        return jsonResponse({ ok: true });
      }
      if (method === "DELETE") {
        store.delete(decodeURIComponent(url.split("/kv/")[1] ?? ""));
        return new Response(null, { status: 204 });
      }
      if (url.includes("?prefix=") || url.endsWith("/api/ext/kv")) {
        const prefix = new URL(url, "https://api.example").searchParams.get("prefix") ?? "";
        const items = [...store.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(([key, value]) => ({ key, value }));
        return jsonResponse(items);
      }
      const key = decodeURIComponent(url.split("/kv/")[1] ?? "");
      return jsonResponse({ key, value: store.get(key) ?? null });
    });

    const token = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const promise = initDreaminExtension({
      window: fake.win,
      timeoutMs: 10,
      autoRefresh: false,
      apiBaseUrl: "https://api.example",
    });
    fake.emit(initPayload(token));
    const dhq = await promise;

    await dhq.kv.set("ride:1", { seats: 3 });
    expect(await dhq.kv.get<{ seats: number }>("ride:1")).toEqual({ seats: 3 });
    expect(await dhq.kv.list("ride:")).toEqual([{ key: "ride:1", value: { seats: 3 } }]);
    await dhq.kv.delete("ride:1");
    expect(await dhq.kv.get("ride:1")).toBeNull();

    const urls = fake.fetchCalls.map((c) => `${c.init.method ?? "GET"} ${c.url}`);
    expect(urls).toContain("PUT https://api.example/api/ext/kv/ride%3A1");
    expect(urls).toContain("GET https://api.example/api/ext/kv/ride%3A1");
    expect(urls.some((u) => u.includes("/api/ext/kv?prefix=ride%3A"))).toBe(true);
    expect(urls).toContain("DELETE https://api.example/api/ext/kv/ride%3A1");
    const auth = (fake.fetchCalls[0]?.init.headers as Record<string, string>)?.authorization;
    expect(auth).toBe(`Bearer ${token}`);
    dhq.destroy();
  });

  it("propagates gateway errors", async () => {
    const fake = makeWindow(() => jsonResponse({ error: "quota exceeded" }, 413));
    const token = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const promise = initDreaminExtension({
      window: fake.win,
      timeoutMs: 10,
      autoRefresh: false,
      apiBaseUrl: "https://api.example",
    });
    fake.emit(initPayload(token));
    const dhq = await promise;
    await expect(dhq.kv.set("big", "x")).rejects.toThrowError(/quota exceeded/);
    dhq.destroy();
  });
});

describe("KV via GD-32 host proxy", () => {
  it("posts flat dreamin:kv:get and resolves from dreamin:kv:result", async () => {
    const fake = makeWindow(() => jsonResponse({}));
    const token = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const promise = initDreaminExtension({
      window: fake.win,
      timeoutMs: 5000,
      autoRefresh: false,
    });
    fake.emit(initPayload(token));
    const dhq = await promise;

    const getPromise = dhq.kv.get<{ seats: number }>("ride:1");
    const frame = fake.posted.find((m) => m.type === "dreamin:kv:get");
    expect(frame?.key).toBe("ride:1");
    expect(typeof frame?.requestId).toBe("string");
    expect(frame?.payload).toBeUndefined();
    fake.emit({
      type: "dreamin:kv:result",
      requestId: frame?.requestId,
      ok: true,
      key: "ride:1",
      value: { seats: 3 },
    });
    await expect(getPromise).resolves.toEqual({ seats: 3 });
    dhq.destroy();
  });

  it("rejects with the host message when the KV reply is ok:false", async () => {
    const fake = makeWindow(() => jsonResponse({}));
    const token = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const promise = initDreaminExtension({
      window: fake.win,
      timeoutMs: 5000,
      autoRefresh: false,
    });
    fake.emit(initPayload(token));
    const dhq = await promise;

    const setPromise = dhq.kv.set("big", "x");
    const frame = fake.posted.find((m) => m.type === "dreamin:kv:set");
    fake.emit({
      type: "dreamin:kv:result",
      requestId: frame?.requestId,
      ok: false,
      error: "This extension does not have permission for that action.",
    });
    await expect(setPromise).rejects.toThrowError(/does not have permission/);
    dhq.destroy();
  });
});

describe("token refresh", () => {
  it("adopts the flat dreamin:token push the GD-32 host sends", async () => {
    const fake = makeWindow(() => jsonResponse({}));
    const token = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const promise = initDreaminExtension({
      window: fake.win,
      timeoutMs: 5000,
      autoRefresh: false,
    });
    fake.emit(initPayload(token));
    const dhq = await promise;
    const fresh = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const refreshPromise = dhq.refreshToken();
    const frame = fake.posted.find((m) => m.type === "dreamin:refresh-token");
    expect(frame).toBeTruthy();
    fake.emit({ type: "dreamin:token", token: fresh, expiresAt: null });
    const claims = await refreshPromise;
    expect(claims.eventId).toBe("evt_1");
    expect(dhq.token).toBe(fresh);
    dhq.destroy();
  });

  it("refreshes via the HTTP context-token endpoint and adopts the new token", async () => {
    const fresh = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const fake = makeWindow((url) => {
      if (url.includes("/context-token")) return jsonResponse({ token: fresh });
      return jsonResponse({});
    });
    const stale = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const promise = initDreaminExtension({
      window: fake.win,
      timeoutMs: 10,
      autoRefresh: false,
      apiBaseUrl: "https://api.example",
    });
    fake.emit({ ...initPayload(stale), payload: { ...(initPayload(stale).payload as object), installId: "inst_9" } });
    const dhq = await promise;
    expect(dhq.token).toBe(stale);
    const claims = await dhq.refreshToken();
    expect(claims.eventId).toBe("evt_1");
    expect(dhq.token).toBe(fresh);
    expect(fake.fetchCalls.some((c) => c.url.includes("/extensions/inst_9/context-token"))).toBe(true);
    dhq.destroy();
  });

  it("re-issues mock tokens in mock mode", async () => {
    const fake = makeWindow(() => jsonResponse({}));
    const dhq = await initDreaminExtension({ window: fake.win, mock: true, autoRefresh: false });
    const before = dhq.token;
    const claims = await dhq.refreshToken();
    expect(claims.eventId).toBe("evt_mock_123");
    expect(dhq.token).toBeTruthy();
    expect(dhq.token).not.toBe(before);
    dhq.destroy();
  });

  it("schedules auto-refresh before expiry", async () => {
    const fake = makeWindow(() => jsonResponse({}));
    const scheduled: Array<{ ms: number }> = [];
    const token = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const promise = initDreaminExtension({
      window: fake.win,
      timeoutMs: 5000,
      refreshSkewMs: 60_000,
      setTimeout: (fn, ms) => {
        scheduled.push({ ms });
        return globalThis.setTimeout(fn, ms);
      },
    });
    fake.emit(initPayload(token));
    const dhq = await promise;
    // One handshake timer (5000) plus the refresh timer (~14 min out).
    const refreshDelay = scheduled.map((s) => s.ms).find((ms) => ms > 5000);
    expect(refreshDelay).toBeGreaterThan(0);
    expect(refreshDelay).toBeLessThanOrEqual(15 * 60_000);
    dhq.destroy();
  });

  it("fails KV calls once the context token has expired", async () => {
    const fake = makeWindow(() => jsonResponse({}));
    const expired = createMockToken(defaultMockContext({ eventId: "evt_1" }), -1000);
    const now = Date.now();
    const promise = initDreaminExtension({
      window: fake.win,
      timeoutMs: 5000,
      autoRefresh: false,
      now: () => now,
    });
    fake.emit(initPayload(expired));
    const dhq = await promise;
    await expect(dhq.kv.get("k")).rejects.toBeInstanceOf(DreaminSdkError);
    dhq.destroy();
  });
});

describe("host-proxied capability gateway API", () => {
  it("posts dreamin:api:* frames and unwraps the ok/data reply (arrays included)", async () => {
    const fake = makeWindow(() => jsonResponse({}));
    const token = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const promise = initDreaminExtension({
      window: fake.win,
      timeoutMs: 5000,
      autoRefresh: false,
    });
    fake.emit(initPayload(token));
    const dhq = await promise;

    const mePromise = dhq.api.getMe();
    const meFrame = fake.posted.find((m) => m.type === "dreamin:api:getMe");
    expect(typeof meFrame?.requestId).toBe("string");
    fake.emit({
      type: "dreamin:api:result",
      requestId: meFrame?.requestId,
      ok: true,
      data: { actorId: "actor-1", role: "attendee", displayName: "Avery" },
    });
    await expect(mePromise).resolves.toEqual({ actorId: "actor-1", role: "attendee", displayName: "Avery" });

    const speakersPromise = dhq.api.getSpeakers();
    const speakersFrame = fake.posted.find((m) => m.type === "dreamin:api:getSpeakers");
    fake.emit({
      type: "dreamin:api:result",
      requestId: speakersFrame?.requestId,
      ok: true,
      data: [{ id: "sp-1", name: "Avery Speaker" }],
    });
    await expect(speakersPromise).resolves.toEqual([{ id: "sp-1", name: "Avery Speaker" }]);
    expect(fake.fetchCalls).toHaveLength(0);
    dhq.destroy();
  });

  it("falls back to the /api/ext gateway URLs when the host does not answer", async () => {
    const fake = makeWindow((url) => {
      if (url.endsWith("/api/ext/speakers")) return jsonResponse([{ id: "sp-1", name: "Avery" }]);
      if (url.endsWith("/api/ext/event")) return jsonResponse({ id: "evt_1", name: "Conf" });
      if (url.endsWith("/api/ext/schedule")) return jsonResponse([{ id: "s-1", title: "Talk" }]);
      return jsonResponse({ error: "not found" }, 404);
    });
    const token = createMockToken(defaultMockContext({ eventId: "evt_1" }));
    const promise = initDreaminExtension({
      window: fake.win,
      timeoutMs: 10,
      autoRefresh: false,
      apiBaseUrl: "https://api.example",
    });
    fake.emit(initPayload(token));
    const dhq = await promise;

    await expect(dhq.api.getSpeakers()).resolves.toEqual([{ id: "sp-1", name: "Avery" }]);
    await expect(dhq.api.getEvent()).resolves.toEqual({ id: "evt_1", name: "Conf" });
    await expect(dhq.api.getSchedule()).resolves.toEqual([{ id: "s-1", title: "Talk" }]);
    const urls = fake.fetchCalls.map((c) => c.url);
    expect(urls.some((u) => u.endsWith("/api/ext/speakers"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/api/ext/event"))).toBe(true);
    expect(urls.some((u) => u.endsWith("/api/ext/schedule"))).toBe(true);
    dhq.destroy();
  });
});
