# Global Compliance, SEC EDGAR, FDA, Clinical Trials & Email Intel x402 API

Live, zero-proxy **x402 v2** pay-per-call Base Mainnet (`eip155:8453`) USDC API running on Cloudflare Workers. No API keys, no subscriptions, and fair billing (payments are never settled on `400`, `404`, or upstream errors).

- **Live Base URL:** `https://x402-global-intel-api.levitinvlad.workers.dev`
- **Discovery:** `/.well-known/x402.json` · `/.well-known/agent-card.json` · `/openapi.json` · `/llms.txt`

## Paid Endpoints

| Endpoint | Price (Base USDC) | Upstream Source |
|---|---:|---|
| `GET /v1/email/verify?email=...` | `$0.01` | Cloudflare DoH (`1.1.1.1`) MX/SPF/DMARC + provider & disposable checks |
| `GET /v1/us/spending?keyword=...&agency=...&limit=...` | `$0.01` | USASpending.gov v2 Federal Contract Awards |
| `GET /v1/fda/enforcement?query=...&status=...&classification=...&limit=...` | `$0.01` | US OpenFDA Drug Recall & Enforcement Reports |
| `GET /v1/trials/search?condition=...&intervention=...&status=...&limit=...` | `$0.01` | ClinicalTrials.gov v2 Clinical Studies |
| `GET /v1/sec/company/{cik}?form=...&limit=...` | `$0.02` | US SEC EDGAR Company Submissions & Recent Filings |

## Run Locally & Test

```bash
npm test
npx wrangler deploy
```
