# Sponsor lead capture (`dreaminhq.sponsor-leads`)

A v2 managed-package reference extension: crew record booth visitors who
agreed to be contacted by a sponsor, and organizers review or export the lead
list as CSV.

## Slots

- `portal.sidebar` (organizer) — `organizer.html`: sponsor booth overview,
  filterable lead list, remove (two-step confirm) and CSV export.
- `crew.app` (crew) — `capture.html`: pick a sponsor booth with lead capture
  enabled, record the visitor's name, email, company and note, and confirm the
  visitor agreed to be contacted.

There is deliberately no attendee slot: leads are shared across the event's
KV slice for this extension, so only organizers and crew (authorized event
staff) can mint a token for it.

## Capabilities (manifest v2)

- `core:sponsors.read` → sponsor names, tiers, booths and capture status via
  the host bridge (`dhq.api.getSponsors()`).
- `data:read`, `data:write` → leads are stored under `lead:<id>`.

## Storage

Lead payload: `{ sponsorId, sponsorName, sponsorBooth, name, email, company,
note, createdAt }`. The email is entered by booth staff, not read from the
platform; the organizer dashboard exports the current filter as CSV.
