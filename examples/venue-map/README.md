# Venue map (`dreaminhq.venue-map`)

A v2 managed-package reference extension: organizers pin rooms, entrances,
food, restrooms and sponsor booths on a simple floor plan, and attendees and
crew see the read-only map.

## Slots

- `portal.sidebar` (organizer) — `organizer.html`: add, edit, reposition and
  remove pins. Click the floor plan preview to place the pin being edited.
- `attendee.more` (attendee) — `map.html`: read-only floor plan and grouped
  guide.
- `crew.app` (crew) — `map.html`: the same read-only guide in the crew app.

## Capabilities (manifest v2)

- `core:event.read` → shows the event name, venue and city.
- `identity:self.read` → greets the signed-in viewer by display name (no email).
- `data:read`, `data:write` → pins are stored in this extension's per-event KV
  slice under `pin:<id>`.

## Storage

Pin payload: `{ name, category, floor, x, y, note, updatedAt }`, where `x` and
`y` are percentages (0–100) on the floor plan and `category` is one of
`Entrance`, `Room`, `Sponsor`, `Food`, `Restroom`, `Other`.

## Local preview

Open `index.html` from a static server and pick a preview, or append
`?dreamin_mock=1` to `organizer.html` / `map.html`.
