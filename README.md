# Global Compliance, SEC EDGAR, FDA, Clinical Trials & Email Intel — x402 + MCP API

Live, zero-proxy **Model Context Protocol (MCP)** and **x402 v2** pay-per-call **Base Mainnet (`eip155:8453`) USDC** server running on Cloudflare Workers. No account, API key, or subscription required. Fair billing: payments are never settled on `400`, `404`, or upstream errors.

- **Official MCP Registry:** `io.github.bergvictor/x402-global-intel-api`
- **Live Remote MCP (Streamable HTTP):** `https://x402-global-intel-api.levitinvlad.workers.dev/mcp`
- **Discovery:** `/.well-known/x402` · `/.well-known/agent-card.json` · `/openapi.json` · `/llms.txt`
- **Settlement Rail:** Base Mainnet USDC (`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) via PayAI + UltravioletaDAO failover facilitator

## Connect in Cline / Claude / Cursor / VS Code

Add this remote Streamable HTTP server to your MCP settings (`initialize`, `tools/list`, and `service_info` are free; paid tool calls use x402 Base Mainnet USDC):

```json
{
  "mcpServers": {
    "x402-global-intel-api": {
      "url": "https://x402-global-intel-api.levitinvlad.workers.dev/mcp",
      "type": "streamableHttp"
    }
  }
}
```

## Endpoints & MCP Tools

| MCP Tool / REST Endpoint | Price (Base USDC) | Upstream Official Source |
|---|---:|---|
| `service_info` / `GET /.well-known/x402` | Free | Machine-readable x402 & MCP discovery manifest |
| `verify_email_dns` / `GET /v1/email/verify?email=...` | `$0.01` | Cloudflare DoH (`1.1.1.1`) MX/SPF/DMARC + disposable checks |
| `search_us_spending` / `GET /v1/us/spending` | `$0.01` | USASpending.gov v2 Federal Contract Awards |
| `search_fda_enforcement` / `GET /v1/fda/enforcement` | `$0.01` | US OpenFDA Drug Recall & Enforcement Reports |
| `search_clinical_trials` / `GET /v1/trials/search` | `$0.01` | ClinicalTrials.gov v2 Clinical Studies |
| `get_sec_company` / `GET /v1/sec/company/{cik}` | `$0.02` | US SEC EDGAR Company Submissions & Recent Filings |

## Test & Deploy

```bash
npm test
npx wrangler deploy
```
