# DNS records (plan only, NOTHING is created)

**Chosen plan: one record only, `short.macdev.online` CNAME to `<new-tunnel-id>.cfargotunnel.com` (proxied), see `docs/SELF-HOST.md` section 8.** The Render/Vercel records below are the alternative plan.

Status: **not created.** Creating or changing DNS needs the owner's approval. This file lists what will be needed so the owner can review it first.

Domain: `macdev.online`. Targets below are placeholders until Render and Vercel show the real values after the owner approves creating the services.

| #   | Name                      | Type  | Value                                                                           | Proxy (Cloudflare)                    | Purpose           |
| --- | ------------------------- | ----- | ------------------------------------------------------------------------------- | ------------------------------------- | ----------------- |
| 1   | `short.macdev.online`     | CNAME | `cname.vercel-dns.com` (Vercel shows the exact target when the domain is added) | DNS only (grey cloud)                 | Web app on Vercel |
| 2   | `api.short.macdev.online` | CNAME | `<service>.onrender.com` (Render shows it)                                      | DNS only first, proxy later if wanted | API on Render     |

Notes:

- Keep both records **DNS only** at first. Proxying Vercel records can break Vercel's certificate issuance. If the API is proxied later, the number of hops changes: re-read "Client IP and TRUST_PROXY" in `docs/DEPLOY.md` before changing `TRUST_PROXY` (`render.yaml` sets 1).
- Email (when a mail provider is approved) adds records on the sending domain: SPF (TXT), DKIM (CNAME or TXT) and DMARC (TXT). The provider shows the values. They are not listed here because the provider is not chosen.
- Before creating anything: lower the TTL, take a note of existing records, and make sure no wildcard record exists that would be shadowed.
- After creating: run `WEB_URL=https://short.macdev.online API_URL=https://api.short.macdev.online bash scripts/ops/smoke-deploy.sh`.
- Rollback: delete the two records (no existing record is modified by this plan).
