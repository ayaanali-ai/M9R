# OathLock Security Hardening Runbook

This runbook records the operational controls that sit outside application code.
It is defensive guidance, not a claim that the service is invulnerable.

## Vercel Firewall order

Evaluate custom rules from top to bottom. Roll every new rule through log-only,
preview enforcement, production log review, and then production enforcement.

1. **Public intake burst limit**
   - Paths: `/api/referral`, `/api/submit-trace`
   - Count by: IP
   - Initial observation ceiling: 60 requests per 60 seconds
   - Enforced ceiling after review: 30 requests per 60 seconds
   - Application enforcement remains stricter for successful route access.
2. **Agent API burst limit**
   - Path starts with: `/api/agent/`
   - Count by: IP
   - Initial observation ceiling: 600 requests per 60 seconds
   - Tune from actual CLI traffic before enforcing.
3. **Webhook and cron burst limit**
   - Paths: `/api/hooks/new-signup`, `/api/internal/work-signal-sweep`
   - Count by: IP
   - Initial observation ceiling: 180 requests per 60 seconds
4. **General API burst limit**
   - Path starts with: `/api/`
   - Count by: IP
   - Initial observation ceiling: 1,000 requests per 60 seconds
   - Keep below any narrower rule so specific limits win first.
5. **Machine-route bot bypasses**
   - `/api/agent/*` only when the `Authorization` header exists.
   - `/api/hooks/new-signup` only when `x-signup-secret` exists.
   - `/api/internal/*` only when the `Authorization` header exists.
   - Rate-limit rules must execute before these bypasses. Header presence is not
     authorization; each application route still validates the credential.

Vercel rate-limit counters are regional, so aggregate traffic can exceed a
configured ceiling across multiple regions. The database-atomic limiter remains
the authoritative control on public intake routes.

## Bot Protection

- Enable managed Bot Protection only after the machine-route rules above are in
  place and CLI `doctor`, signup webhook, and cron smoke tests pass in preview.
- Do not challenge `/api/agent/*`; browser challenges break legitimate CLI and
  resident traffic.
- Keep verified search and link-preview bots allowed for public pages.
- Use Attack Mode only during an active incident and with a bounded duration.
- Never pause Vercel system DDoS mitigations as routine troubleshooting.

## Application controls

- All `/api/*` responses are private, non-cacheable, same-origin resources.
- Cross-site browser writes are rejected; server-to-server calls without browser
  origin metadata remain available and must authenticate at the route.
- API requests with malformed or oversized `Content-Length` are rejected before
  route parsing. The default ceiling is 4 MiB.
- Public intake, admin, and signup-webhook routes use atomic database rate limits.
- Rate-limit keys are SHA-256 pseudonyms, not raw client IP addresses, and expire
  through the daily maintenance job after 48 hours.
- Administrative queries and high-volume dashboard lists have explicit caps.
- Static bearer credentials use constant-time digest comparison.

## Required secrets

- `RATE_LIMIT_PEPPER`: random, server-only, independently generated per environment.
- `ADMIN_PASSWORD`: long random credential; rotate after suspected disclosure.
- `CRON_SECRET`: unique to scheduled internal routes.
- `SIGNUP_WEBHOOK_SECRET`: unique to the Supabase webhook.
- Supabase service-role keys must never be exposed through `NEXT_PUBLIC_*`, logs,
  browser bundles, reports, or evidence drafts.

## Verification after every security deployment

1. Run dependency audit, typecheck, lint, tests, and production build.
2. Confirm unauthenticated private routes return `401` or `403`.
3. Confirm cross-origin state-changing API requests return `403`.
4. Confirm API responses contain `private, no-store` and no private CORS wildcard.
5. Confirm `npx oathlock doctor` passes through Bot Protection.
6. Confirm bounded rate-limit smoke testing produces `429`.
7. Run passive ZAP against production and active ZAP only against staging.
8. Review Vercel firewall logs for false positives before enforcing new rules.

## Remaining CSP work

Production blocks `unsafe-eval` and inline event-handler attributes. Next.js still
requires inline framework scripts and some inline styles for the current static
rendering model. Removing the remaining `unsafe-inline` allowances requires a
nonce-based, fully dynamic rendering migration or a validated SRI strategy. That
trade-off must be load-tested before rollout because nonce rendering removes
static page caching and increases origin load.
