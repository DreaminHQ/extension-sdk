# @dreamin/extension-sdk

The host bridge for sandboxed DreaminHQ extensions (GD-33). Extensions run
in strict sandboxed iframes with no backend of their own: the portal host
hands them a short-lived context token, theme tokens and settings over
`postMessage`, and the SDK exposes a small typed surface on top of it.

Zero runtime dependencies. TypeScript + ESM, plus a single-file bundle
(`dist/dreamin-extension-sdk.js`, global `DreaminExtensionSDK`) for
`<script src="...">` vibe coding.

## Install

From this repository:

```sh
git clone https://github.com/mhamzas/dreamin-extension-sdk.git
cd dreamin-extension-sdk
pnpm install
pnpm build
```

Or with no build step at all, load the hosted single-file bundle:

```html
<script src="https://cdn.dreaminhq.com/sdk/dreamin-extension-sdk.js"></script>
<script>
  const dhq = await window.DreaminExtensionSDK.initDreaminExtension();
</script>
```

The `examples/` folder carries complete reference extensions you can copy and
serve locally with `?dreamin_mock=1`.

## Usage

```ts
import { initDreaminExtension } from "@dreamin/extension-sdk";

const dhq = await initDreaminExtension();

// Context handed over by the host (dreamin:init)
dhq.context.eventId; // "evt_…"
dhq.context.orgId;
dhq.context.role; // "organizer" | "editor" | "attendee" | …
dhq.context.scopes; // ["event:read", "kv:read", …]
dhq.context.theme; // { paper, ink, accent }
dhq.context.settings; // install settings from the manifest settingsSchema

// Scoped JSON KV store (extension_id, event_id), 5 MB per event — GD-31
await dhq.kv.set("ride:1", { from: "City A", seats: 3 });
const ride = await dhq.kv.get("ride:1");
const rides = await dhq.kv.list("ride:");
await dhq.kv.delete("ride:1");

// Host public API (requires the matching scope)
const event = await dhq.api.getEvent();
const schedule = await dhq.api.getSchedule();
const me = await dhq.api.getMe();
await dhq.api.awardPoints("Met a new person", 10);

// Host UI helpers
dhq.ui.toast("Saved");
dhq.ui.resize(); // auto-height; the SDK also observes resizes automatically

// Token (15 minute context JWT, auto-refreshed ahead of expiry)
await dhq.refreshToken();
dhq.destroy();
```

## What the SDK does for you

- **Handshake.** Waits for the host `dreamin:init` message (context JWT,
  theme, settings), normalises JWT claim aliases (`callerRole`,
  `grantedScopes`, …), and rejects with `DreaminHandshakeTimeoutError`
  after 5s when no host answers.
- **Theme injection.** Writes `--dhq-paper`, `--dhq-ink` and `--dhq-accent`
  (plus the portal's own `--paper`, `--ink`, `--sf-blue`, `--sf-deep`
  names) onto `:root`, with DreaminHQ design-token defaults. Only plain
  colour values are accepted; anything else is dropped.
- **Token auto-refresh.** Schedules a refresh ahead of the JWT `exp`
  (15 minute TTL, 60s skew), asks the host over `dreamin:refresh-token`,
  and falls back to
  `POST /api/events/:eventId/extensions/:installId/context-token`.
- **KV + API transport.** KV/API calls are proxied to the host over
  `postMessage` when it answers; otherwise they fall back to the GD-31
  HTTP gateway (`GET/PUT/DELETE /api/ext/kv/:key`, `GET /api/ext/kv`)
  with the scoped context token as the bearer token.
- **Mock mode.** Open any extension page with `?dreamin_mock=1` (or pass
  `{ mock: true }`) to run against an in-memory fake host: fake context,
  seeded KV (`mockKv`), in-memory `api` responses. No portal needed.

## Mock mode options

```ts
const dhq = await initDreaminExtension({
  mock: true,
  mockContext: { role: "organizer", settings: { venueCity: "Example City" } },
  mockKv: { "ride:1": { from: "Example City", seats: 2 } },
});
```

## Security notes

- Every `postMessage` targets the host origin only (derived from
  `document.referrer`, or pass `hostOrigin`). The SDK never posts to `"*"`
  unless no referrer exists, which is a local-development case only.
- Incoming messages from any other origin are ignored.
- The organizer's session cookie / bearer token never enters the iframe;
  extensions only ever see the scoped, short-lived context token (GD-32).

## Development

```sh
pnpm build      # ESM dist/index.js + single-file bundle dist/dreamin-extension-sdk.js + .d.ts
pnpm test       # vitest: handshake, KV, token refresh, mock mode
pnpm typecheck
```

To preview a reference extension locally, build the bundle, serve this
repository over a static server, and open
`examples/room-readiness/organizer.html?dreamin_mock=1`. Mock mode uses an
in-memory KV store, so state resets when the tab closes.
