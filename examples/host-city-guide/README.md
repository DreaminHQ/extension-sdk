# Host city guide (reference extension)

A first-party, zero-backend DreaminHQ extension for curating local
recommendations for attendees: coffee, food, transit, accessibility notes and
short tips. It is seeded into the community catalog as
`dreaminhq.host-city-guide`.

## What it demonstrates

- One extension bundle serving an organizer editor and an attendee reader:
  - `portal.sidebar` -> `organizer.html` (add, edit and remove places)
  - `attendee.more` -> `guide.html` (read-only guide grouped by category)
  - `index.html` is a local-preview index for the directory entry URL.
- Role-appropriate UI: the guided reader never renders edit controls.
- Organizer install settings for the guide title and introduction.
- Host theme variables (`--dhq-surface`, `--dhq-line`, `--dhq-accent`, and
  friends) and `dhq.ui.resize()` / `dhq.ui.toast()`.
- KV-backed places, one key per place: `place:<id>` with
  `{ name, category, area, tip, url, updatedAt }`.
- Clearly labelled example data in local mock mode when no places exist yet.

## Manifest

- **Scopes:** `kv:read`, `kv:write` (no sensitive scopes, no event PII).
- **Settings:**
  - `guideTitle` (optional): defaults to "Host city guide".
  - `intro` (optional): short introduction above the recommendations.

## Local preview

From the repository root:

```bash
pnpm extensions:prepare
# Then serve packages/extension-sdk/examples over a local static server
# and open host-city-guide/organizer.html?dreamin_mock=1
# or host-city-guide/guide.html?dreamin_mock=1
```

`extensions:prepare` builds the SDK bundle and copies it next to the examples.
Mock mode uses an in-memory KV store; the reader shows two clearly labelled
example places until you add real ones in the organizer page.

In the real host, install the extension from Portal > Extensions > Available,
fill in the optional title and intro, add places from **Host city guide** in
the sidebar, and attendees will see the **City guide** tile in the More tab.

## Source on GitHub

<https://github.com/mhamzas/DreaminEvent/tree/main/packages/extension-sdk/examples/host-city-guide>
