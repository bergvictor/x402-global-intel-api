# Cline / Automated MCP Installation Guide — x402-global-intel-api

This is a hosted remote **Streamable HTTP** MCP server. No local packages, build steps, or API keys are required.

1. Add the following entry to Cline's `cline_mcp_settings.json` under `mcpServers`:

```json
{
  "mcpServers": {
    "x402-global-intel-api": {
      "url": "https://x402-global-intel-api.levitinvlad.workers.dev/mcp",
      "type": "streamableHttp",
      "disabled": false,
      "autoApprove": ["service_info"]
    }
  }
}
```

2. Verify connectivity by calling the free `service_info` tool.
3. Paid tools (`verify_email_dns`, `search_us_spending`, `search_fda_enforcement`, `search_clinical_trials`, `get_sec_company`) return standard HTTP 402 `PAYMENT-REQUIRED` headers for x402 Base Mainnet USDC (`$0.01–$0.02` per call).
