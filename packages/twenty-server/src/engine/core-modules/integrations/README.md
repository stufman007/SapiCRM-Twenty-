# Integrations gateway

A public ingestion gateway for two use cases:

1. **Lead capture** from landing pages — `POST /integrations/leads`
2. **Support history sync** from another app (server-to-server) — `POST /integrations/support`

Both endpoints run inside the Twenty server process and forward validated
records to Twenty's own REST API using a server-side API key. This keeps the
real API key off the public landing page, while still going through the same
validated, permissioned record-creation path the public REST API uses.

```
Landing page  ──(public token)──▶  /integrations/leads   ──┐
                                                            ├─▶  internal /rest/* (Bearer API key)  ─▶ records
Support app   ──(secret token)──▶  /integrations/support ──┘
```

## Setup

1. In the app, go to **Settings → APIs & Webhooks** and create an API key.
   Copy the generated token.
2. Configure the environment variables below on the **server** (and worker, if
   you want parity — only the server serves HTTP):

| Variable | Required | Default | Description |
|---|---|---|---|
| `INTEGRATIONS_API_ENABLED` | yes | `false` | Master switch. Endpoints 404 when off. |
| `INTEGRATIONS_TWENTY_API_KEY` | yes | — | Twenty API key used server-side to create records. |
| `INTEGRATIONS_INTERNAL_API_URL` | no | `http://localhost:3000` | Base URL of the internal REST API. |
| `LEADS_CAPTURE_TOKEN` | for leads | — | Public token landing pages must send. |
| `LEADS_ALLOWED_ORIGINS` | no | `*` | Comma-separated CORS allowlist, or `*`. |
| `LEADS_TARGET_OBJECT` | no | `people` | REST object leads are created in. |
| `SUPPORT_INGEST_TOKEN` | for support | — | Secret token for the support endpoint. |
| `SUPPORT_TARGET_OBJECT` | no | `notes` | REST object support records are created in. |
| `INTEGRATIONS_RATE_LIMIT` | no | `30` | Max requests per IP per window. |
| `INTEGRATIONS_RATE_TTL` | no | `60000` | Rate-limit window in ms. |

> Generate strong tokens, e.g. `openssl rand -base64 32`. Keep
> `LEADS_CAPTURE_TOKEN` separate from `SUPPORT_INGEST_TOKEN`; the lead token is
> exposed in browser code, the support token must stay server-side only.

## Lead capture — `POST /integrations/leads`

Authenticate with the public token via the `x-integration-token` header (or a
`token` field in the body). CORS is enforced from `LEADS_ALLOWED_ORIGINS`.

```bash
curl -X POST https://crm.yourdomain.com/integrations/leads \
  -H 'Content-Type: application/json' \
  -H 'x-integration-token: <LEADS_CAPTURE_TOKEN>' \
  -d '{
    "firstName": "Jane",
    "lastName": "Doe",
    "email": "jane@example.com",
    "phone": "+420123456789",
    "company": "Acme",
    "source": "spring-campaign",
    "additionalFields": { "leadSource": "Landing - pricing" }
  }'
```

Browser example (drop into a landing page; never embed the support token here):

```html
<form id="lead-form">
  <input name="firstName" />
  <input name="email" type="email" required />
  <!-- honeypot: keep visually hidden, bots fill it -->
  <input name="_honeypot" tabindex="-1" autocomplete="off"
         style="position:absolute;left:-9999px" />
</form>
<script>
document.getElementById('lead-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target).entries());
  await fetch('https://crm.yourdomain.com/integrations/leads', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-integration-token': 'PUBLIC_LEADS_TOKEN',
    },
    body: JSON.stringify(data),
  });
});
</script>
```

Accepted fields: `firstName`, `lastName`, `name` (full name fallback), `email`,
`phone`, `phoneCallingCode`, `jobTitle`, `city`, `company`, `source`,
`campaign`, `additionalFields` (merged verbatim — use for custom fields),
`_honeypot`. At least an email or a name is required.

Responses: `201` with `{ id, status: "created" }`, or `200` with
`{ status: "ignored" }` when the honeypot trips.

## Support history sync — `POST /integrations/support`

Server-to-server only. Authenticate with `SUPPORT_INGEST_TOKEN` via the
`x-integration-token` header or `Authorization: Bearer`.

```bash
curl -X POST https://crm.yourdomain.com/integrations/support \
  -H 'Content-Type: application/json' \
  -H 'x-integration-token: <SUPPORT_INGEST_TOKEN>' \
  -d '{
    "subject": "Refund request #4821",
    "message": "Customer asked for a refund...",
    "status": "resolved",
    "externalId": "ZD-4821",
    "contactEmail": "jane@example.com",
    "occurredAt": "2026-06-10T09:30:00Z",
    "additionalFields": { "ticketStatus": "resolved" }
  }'
```

By default records are created as **Notes** (`title` ← `subject`, `bodyV2` ←
`message`). To store richer support data, create a custom object (e.g.
`supportTickets`) with the fields you need, set `SUPPORT_TARGET_OBJECT` to its
plural REST path, and pass your fields through `additionalFields`.

## Security notes

- The lead token is public by design; rate limiting (`INTEGRATIONS_RATE_LIMIT`)
  + honeypot + CORS limit abuse. Put a WAF/CAPTCHA in front for high-value forms.
- Tokens are compared in constant time.
- Disable the whole gateway by unsetting `INTEGRATIONS_API_ENABLED`.
