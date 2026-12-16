# Room readiness (reference extension)

A first-party, zero-backend DreaminHQ extension for checking that each session
room is ready before doors open: AV, display, captions, signage, water and notes.
It is seeded into the community catalog as `dreaminhq.room-readiness`.

## What it demonstrates

- One extension bundle serving two slots through slot `path` values:
  - `portal.sidebar` -> `organizer.html` (full checklist editor)
  - `portal.overview.card` -> `card.html` (compact event-day summary)
  - `index.html` is a local-preview index for the directory entry URL.
- Organizer install settings that drive the rooms and checklist items.
- Host theme variables (`--dhq-surface`, `--dhq-line`, `--dhq-accent`, and
  friends) so the pages inherit the portal palette.
- KV-backed state, one key per room: `room:<room-slug>` with
  `{ name, checked: string[], notes, updatedAt }`.
- Loading, empty, error, save and reset states built with plain DOM APIs and
  `textContent` (no HTML injection from attendee or organizer text).

## Manifest

- **Scopes:** `kv:read`, `kv:write` (no sensitive scopes, no event PII).
- **Settings:**
  - `rooms` (required): room names, one per line or comma separated.
  - `checklist` (optional): checks, one per line; falls back to the built-in
    default checklist when omitted.

## Local preview

From the repository root:

```bash
pnpm extensions:prepare
# Then serve packages/extension-sdk/examples over a local static server
# and open room-readiness/organizer.html?dreamin_mock=1
# or room-readiness/card.html?dreamin_mock=1
```

`extensions:prepare` builds the SDK bundle and copies it next to the examples.
Mock mode uses an in-memory KV store, so checks and notes work in the preview
and reset when the tab closes. When `rooms` is missing in mock mode the page
shows clearly labelled example rooms.

In the real host, install the extension from Portal > Extensions > Available,
enter your rooms, then open **Room readiness** from the sidebar or view the
summary on Event Overview.

## Source on GitHub

<https://github.com/mhamzas/DreaminEvent/tree/main/packages/extension-sdk/examples/room-readiness>
