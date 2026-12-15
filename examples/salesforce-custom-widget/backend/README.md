# Backend half of the Salesforce custom widget (example)

The static page (`../index.html`) is the public-facing half: it reads
event facts through the scoped SDK bridge (`dhq.api.getEvent()` /
`dhq.api.getSchedule()`) and asks for no attendee identity and no KV.

This folder documents the backend half an integration like this needs.
It is reference material, not a runnable service: point your own
receiver at the same contract.

## The contract

1. The manifest subscribes to `registration.confirmed` in its
   `webhooks` array (see `../dreamin-extension.json`).
2. DreaminHQ delivers each event as an HTTPS POST whose raw body is
   signed with HMAC-SHA256 in the `x-dreamin-signature` header
   (the same signing `apps/api/src/inbound-webhook.ts` and
   `flows.ts` use for connector deliveries).
3. Your receiver verifies before it trusts anything:

   ```js
   import { createHmac, timingSafeEqual } from "node:crypto";

   function verify(rawBody, signatureHex, secret) {
     const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
     const a = Buffer.from(expected);
     const b = Buffer.from(signatureHex ?? "");
     return a.length === b.length && timingSafeEqual(a, b);
   }
   ```

   Always verify against the exact raw bytes you received, never a
   re-serialised object, and reject unsigned deliveries outright.

4. Only then map the payload to your CRM (here: a Salesforce Lead or
   Contact update) and answer `2xx`. Failures should be loud: log the
   delivery id and return `5xx` so the sender can retry, never `2xx`
   with a silently dropped event.

## Rules this example follows

- Least privilege: the manifest requests `event:read` and
  `schedule:read` only. Registration data reaches the backend through
  the signed webhook, not through broad read scopes.
- No organizer session token ever reaches the iframe or this receiver;
  the bridge carries only the short-lived scoped context token.
- The webhook secret lives server-side only (the install stores it
  encrypted; never ship it in the static bundle).

In mock mode (`../index.html?dreamin_mock=1`) the page renders against
the SDK's sample context; there is no backend to call locally.
