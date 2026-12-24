/**
 * Cloudflare Worker: Global B2B, Compliance & Life-Sciences Intelligence x402 v2 API
 * Monetized natively via x402 Pay-Per-Call Base Mainnet USDC + auto-indexable x402 Bazaar metadata.
 */

import {
  getSecCompany,
  searchClinicalTrials,
  searchFdaEnforcement,
  searchUsSpending,
  verifyEmail,
} from './clients.js';
import { buildPaymentRequiredBody, handlePaidRequest, verifyAndExecutePaid } from './x402.js';

const SERVICE_TITLE = 'Global Compliance, SEC EDGAR, FDA, Trials & Email Intel x402 API';

const MCP_TOOLS = [
  {
    name: 'service_info',
    description: 'Free tool returning pricing, Base Mainnet USDC x402 payment details, and endpoint catalog.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'verify_email',
    description: 'Verify email syntax, disposable/role status, mail provider, and live DNS MX/SPF/DMARC via Cloudflare DoH. Paid: $0.01 Base USDC via x402.',
    inputSchema: { type: 'object', required: ['email'], properties: { email: { type: 'string' } } },
  },
  {
    name: 'search_us_spending',
    description: 'Search live US federal contract awards (USASpending.gov v2). Paid: $0.01 Base USDC via x402.',
    inputSchema: { type: 'object', properties: { keyword: { type: 'string' }, agency: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } } },
  },
  {
    name: 'search_fda_enforcement',
    description: 'Search US OpenFDA drug recall and enforcement reports. Paid: $0.01 Base USDC via x402.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' }, status: { type: 'string' }, classification: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } } },
  },
  {
    name: 'search_clinical_trials',
    description: 'Search ClinicalTrials.gov v2 clinical studies. Paid: $0.01 Base USDC via x402.',
    inputSchema: { type: 'object', properties: { condition: { type: 'string' }, intervention: { type: 'string' }, status: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } } },
  },
  {
    name: 'get_sec_company',
    description: 'Fetch US SEC EDGAR company profile and recent 10-K/10-Q/8-K/Form 4 filings by CIK. Paid: $0.02 Base USDC via x402.',
    inputSchema: { type: 'object', required: ['cik'], properties: { cik: { type: 'string' }, form: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 50 } } },
  },
];

async function handleMcpRequest(request, env, origin, fetchImpl) {
  let msg;
  try {
    msg = await request.json();
  } catch {
    return jsonRes({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }, 400);
  }
  const id = msg?.id ?? null;
  const method = msg?.method;
  if (method === 'notifications/initialized') return new Response(null, { status: 202, headers: { 'Access-Control-Allow-Origin': '*' } });
  if (method === 'ping') return jsonRes({ jsonrpc: '2.0', id, result: {} });
  if (method === 'initialize') {
    return jsonRes({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2025-03-26',
        capabilities: { tools: {} },
        serverInfo: { name: 'x402-global-intel-api', version: '1.1.0' },
      },
    });
  }
  if (method === 'tools/list') {
    return jsonRes({ jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } });
  }
  if (method === 'tools/call') {
    const name = msg?.params?.name;
    const args = msg?.params?.arguments || {};
    if (name === 'service_info') {
      return jsonRes({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(buildDiscovery(origin, env), null, 2) }] },
      });
    }
    const paymentRaw = msg?.params?._meta?.['x402/payment'] || request.headers.get('PAYMENT-SIGNATURE') || request.headers.get('X-PAYMENT');
    const dispatch = {
      verify_email: { routeSpec: ROUTES.emailVerify, resourceUrl: `${origin}/v1/email/verify`, handler: () => verifyEmail(args.email || '') },
      search_us_spending: { routeSpec: ROUTES.usSpending, resourceUrl: `${origin}/v1/us/spending`, handler: () => searchUsSpending({ keyword: args.keyword || '', agency: args.agency || '', limit: args.limit || 10 }) },
      search_fda_enforcement: { routeSpec: ROUTES.fdaEnforcement, resourceUrl: `${origin}/v1/fda/enforcement`, handler: () => searchFdaEnforcement({ query: args.query || '', status: args.status || '', classification: args.classification || '', limit: args.limit || 10 }) },
      search_clinical_trials: { routeSpec: ROUTES.clinicalTrials, resourceUrl: `${origin}/v1/trials/search`, handler: () => searchClinicalTrials({ condition: args.condition || '', intervention: args.intervention || '', status: args.status || '', limit: args.limit || 10 }) },
      get_sec_company: { routeSpec: ROUTES.secCompany, resourceUrl: `${origin}/v1/sec/company/${encodeURIComponent(String(args.cik || '{cik}'))}`, handler: () => getSecCompany(args.cik || '', { form: args.form || '', limit: args.limit || 15 }) },
    }[name];
    if (!dispatch) {
      return jsonRes({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${name}` } }, 400);
    }
    const res = await verifyAndExecutePaid({ ...dispatch, paymentRaw, env, fetchImpl });
    if (!res.ok) {
      if (res.status === 402 && res.requirements) {
        const prBody = buildPaymentRequiredBody(res.requirements, SERVICE_TITLE);
        const prHeader = btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(prBody))));
        return jsonRes({
          jsonrpc: '2.0',
          id,
          error: { code: 402, message: res.error || 'Payment Required (Base Mainnet USDC via x402)', data: prBody },
        }, 402, { 'PAYMENT-REQUIRED': prHeader });
      }
      return jsonRes({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: JSON.stringify({ error: res.error, charged: false }) }] } });
    }
    return jsonRes({
      jsonrpc: '2.0',
      id,
      result: {
        _meta: { 'x402/payment-response': res.receipt },
        content: [{ type: 'text', text: JSON.stringify(res.data, null, 2) }],
      },
    });
  }
  return jsonRes({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }, 404);
}

export const ROUTES = {
  emailVerify: {
    path: '/v1/email/verify',
    priceUsd: '0.01',
    amountAtomic: '10000',
    description: 'Verify email syntax, disposable/role status, mail provider, and live DNS MX/SPF/DMARC records via Cloudflare DoH.',
    outputSchema: {
      input: { type: 'http', method: 'GET', queryParams: { email: 'Email address to verify (e.g. contact@stripe.com)' } },
      output: { type: 'object', properties: { email: { type: 'string' }, deliverability: { type: 'string' }, hasMx: { type: 'boolean' }, provider: { type: 'string' } } },
    },
  },
  usSpending: {
    path: '/v1/us/spending',
    priceUsd: '0.01',
    amountAtomic: '10000',
    description: 'Search live US federal government contract awards (USASpending.gov v2) by keyword and awarding agency sorted by dollar value.',
    outputSchema: {
      input: { type: 'http', method: 'GET', queryParams: { keyword: 'Search keyword (e.g. cybersecurity)', agency: 'Toptier awarding agency name', limit: 'integer (1-50)' } },
      output: { type: 'object', properties: { count: { type: 'integer' }, awards: { type: 'array' } } },
    },
  },
  fdaEnforcement: {
    path: '/v1/fda/enforcement',
    priceUsd: '0.01',
    amountAtomic: '10000',
    description: 'Search official US OpenFDA drug recall and enforcement reports by product/reason query, recall status, and severity class.',
    outputSchema: {
      input: { type: 'http', method: 'GET', queryParams: { query: 'Product or recall reason keyword', status: 'Ongoing, Completed, or Terminated', classification: 'Class I, Class II, or Class III', limit: 'integer (1-50)' } },
      output: { type: 'object', properties: { count: { type: 'integer' }, recalls: { type: 'array' } } },
    },
  },
  clinicalTrials: {
    path: '/v1/trials/search',
    priceUsd: '0.01',
    amountAtomic: '10000',
    description: 'Search live ClinicalTrials.gov v2 clinical studies by medical condition, intervention/drug, and recruitment status.',
    outputSchema: {
      input: { type: 'http', method: 'GET', queryParams: { condition: 'Medical condition (e.g. diabetes)', intervention: 'Drug or intervention name', status: 'RECRUITING, ACTIVE_NOT_RECRUITING, or COMPLETED', limit: 'integer (1-50)' } },
      output: { type: 'object', properties: { count: { type: 'integer' }, studies: { type: 'array' } } },
    },
  },
  secCompany: {
    path: '/v1/sec/company/{cik}',
    priceUsd: '0.02',
    amountAtomic: '20000',
    description: 'Fetch US SEC EDGAR company profile, tickers, SIC classification, and direct URLs to recent 10-K/10-Q/8-K/Form 4 filings by CIK.',
    outputSchema: {
      input: { type: 'http', method: 'GET', pathParams: { cik: 'US SEC numeric CIK (1-10 digits, e.g. 320193 for Apple)' }, queryParams: { form: 'Optional SEC form filter (e.g. 10-K, 8-K)', limit: 'integer (1-50)' } },
      output: { type: 'object', properties: { cik: { type: 'string' }, name: { type: 'string' }, tickers: { type: 'array' }, filings: { type: 'array' } } },
    },
  },
};

function jsonRes(obj, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT, PAYMENT-SIGNATURE',
      'Access-Control-Expose-Headers': 'PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE',
      ...extraHeaders,
    },
  });
}

function buildDiscovery(origin, env) {
  return {
    name: SERVICE_TITLE,
    version: '1.0.0',
    protocol: 'x402',
    network: env.NETWORK || 'eip155:8453',
    asset: env.USDC_ASSET || '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    payTo: env.PAY_TO,
    endpoints: Object.values(ROUTES).map((r) => ({
      url: `${origin}${r.path}`,
      method: 'GET',
      priceUsdc: r.priceUsd,
      amountAtomic: r.amountAtomic,
      description: r.description,
    })),
    docs: {
      openapi: `${origin}/openapi.json`,
      health: `${origin}/health`,
    },
  };
}

function buildOpenApi(origin, env) {
  const paths = {};
  const asset = env.USDC_ASSET || '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
  const network = env.NETWORK || 'eip155:8453';
  for (const r of Object.values(ROUTES)) {
    const parameters = [];
    for (const [name, desc] of Object.entries(r.outputSchema?.input?.pathParams || {})) {
      parameters.push({ name, in: 'path', required: true, description: desc, schema: { type: 'string', pattern: '^[0-9]{1,10}$' } });
    }
    for (const [name, desc] of Object.entries(r.outputSchema?.input?.queryParams || {})) {
      parameters.push({
        name,
        in: 'query',
        required: name === 'email',
        description: desc,
        schema: { type: desc.includes('integer') ? 'integer' : 'string' },
      });
    }
    paths[r.path] = {
      get: {
        summary: r.description,
        description: `${r.description} Paid per call in Base Mainnet USDC via x402 (never settles on 400, 404, or upstream errors).`,
        parameters,
        'x-payment-info': {
          price: { mode: 'fixed', amount: r.priceUsd, currency: 'USD' },
          protocols: [{ x402: { network, asset, payTo: env.PAY_TO } }],
        },
        responses: {
          200: { description: 'Structured JSON response', content: { 'application/json': { schema: r.outputSchema?.output || { type: 'object' } } } },
          402: { description: 'Payment Required (Base Mainnet USDC via x402)' },
        },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: {
      title: SERVICE_TITLE,
      version: '1.0.0',
      description: 'Official zero-proxy API for DNS MX/SPF/DMARC email deliverability checks, USASpending federal contract awards, OpenFDA drug recalls, ClinicalTrials.gov v2 studies, and US SEC EDGAR filings — monetized per call in Base Mainnet USDC via x402.',
      contact: {
        name: 'Victor Berg',
        url: 'https://github.com/bergvictor/x402-global-intel-api',
        email: 'bergvictor1999@gmail.com',
      },
      'x-guidance': 'Use /v1/email/verify for live DNS MX/SPF/DMARC lead verification, /v1/us/spending for US federal contract intelligence, /v1/fda/enforcement for FDA drug recalls, /v1/trials/search for ClinicalTrials.gov v2 studies, and /v1/sec/company/{cik} for US SEC EDGAR company profiles and filings. All paid routes return HTTP 402 with x402 v2 Base Mainnet USDC requirements and never charge on 400/404/upstream errors.',
    },
    servers: [{ url: origin }],
    paths,
  };
}

export async function handleFetch(request, env, { fetchImpl = fetch } = {}) {
  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT, PAYMENT-SIGNATURE, Mcp-Session-Id',
      },
    });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/mcp' && request.method === 'POST') return handleMcpRequest(request, env, url.origin, fetchImpl);
  if (path === '/mcp' && request.method === 'GET') {
    return jsonRes({
      name: 'x402-global-intel-api',
      title: SERVICE_TITLE,
      version: '1.1.1',
      transport: 'streamable-http',
      endpoint: `${url.origin}/mcp`,
      registry: 'io.github.bergvictor/x402-global-intel-api',
      freeMethods: ['initialize', 'ping', 'tools/list', 'tools/call(service_info)'],
      tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
      x402: { network: env.NETWORK || 'eip155:8453', asset: env.USDC_ASSET, payTo: env.PAY_TO, facilitator: env.FACILITATOR_URL || 'https://facilitator.payai.network' },
    });
  }
  if (path === '/.well-known/x402') {
    return jsonRes({ version: 1, resources: Object.values(ROUTES).map((r) => `${url.origin}${r.path}`) });
  }
  if (path === '/' || path === '/.well-known/x402.json') return jsonRes(buildDiscovery(url.origin, env));
  if (path === '/favicon.ico' || path === '/favicon.svg') {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0F172A"/><circle cx="32" cy="32" r="18" fill="none" stroke="#38BDF8" stroke-width="3.5"/><path d="M14 32h36M32 14a26 26 0 0 1 0 36M32 14a26 26 0 0 0 0 36" fill="none" stroke="#22D3EE" stroke-width="2.5"/></svg>';
    return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' } });
  }
  if (path === '/health') return jsonRes({ ok: true, service: 'x402-global-intel-api', network: env.NETWORK || 'eip155:8453', facilitator: env.FACILITATOR_URL || 'https://facilitator.payai.network', mcp: `${url.origin}/mcp` });
  if (path === '/openapi.json') return jsonRes(buildOpenApi(url.origin, env));
  if (path === '/.well-known/agent-card.json' || path === '/.well-known/agent.json') {
    return jsonRes({
      name: SERVICE_TITLE,
      description: 'Pay-per-call Base Mainnet USDC API & Streamable HTTP MCP server via x402 for DNS email verification, USASpending federal awards, OpenFDA recalls, ClinicalTrials.gov v2, and SEC EDGAR filings.',
      url: url.origin,
      mcp: `${url.origin}/mcp`,
      version: '1.1.0',
      capabilities: { x402: true, mcp: true, network: env.NETWORK || 'eip155:8453', asset: env.USDC_ASSET, payTo: env.PAY_TO },
      skills: Object.values(ROUTES).map((r) => ({ id: r.path, name: r.path, description: r.description, priceUsdc: r.priceUsd })),
    });
  }
  if (path === '/llms.txt') {
    const lines = [
      `# ${SERVICE_TITLE}`,
      `Base URL: ${url.origin}`,
      `Payment Protocol: x402 v2 (HTTP 402, Base Mainnet USDC eip155:8453 to ${env.PAY_TO})`,
      `Streamable HTTP MCP: POST ${url.origin}/mcp (free initialize, tools/list, and service_info)`,
      `Discovery JSON: ${url.origin}/.well-known/x402 and ${url.origin}/.well-known/x402.json`,
      `OpenAPI 3.1: ${url.origin}/openapi.json`,
      '',
      '## Paid Endpoints (No API key or signup required — pay per call via x402)',
      ...Object.values(ROUTES).map((r) => `- GET ${url.origin}${r.path} (${r.priceUsd} USDC): ${r.description}`),
    ];
    return new Response(lines.join('\n') + '\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' } });
  }

  if (path === '/v1/email/verify') {
    return handlePaidRequest({
      request,
      env,
      routeSpec: ROUTES.emailVerify,
      fetchImpl,
      handler: () => verifyEmail(url.searchParams.get('email') || ''),
    });
  }

  if (path === '/v1/us/spending') {
    return handlePaidRequest({
      request,
      env,
      routeSpec: ROUTES.usSpending,
      fetchImpl,
      handler: () => searchUsSpending({
        keyword: url.searchParams.get('keyword') || '',
        agency: url.searchParams.get('agency') || '',
        limit: url.searchParams.get('limit') || 10,
      }),
    });
  }

  if (path === '/v1/fda/enforcement') {
    return handlePaidRequest({
      request,
      env,
      routeSpec: ROUTES.fdaEnforcement,
      fetchImpl,
      handler: () => searchFdaEnforcement({
        query: url.searchParams.get('query') || '',
        status: url.searchParams.get('status') || '',
        classification: url.searchParams.get('classification') || '',
        limit: url.searchParams.get('limit') || 10,
      }),
    });
  }

  if (path === '/v1/trials/search') {
    return handlePaidRequest({
      request,
      env,
      routeSpec: ROUTES.clinicalTrials,
      fetchImpl,
      handler: () => searchClinicalTrials({
        condition: url.searchParams.get('condition') || '',
        intervention: url.searchParams.get('intervention') || '',
        status: url.searchParams.get('status') || '',
        limit: url.searchParams.get('limit') || 10,
      }),
    });
  }

  const secMatch = path.match(/^\/v1\/sec\/company\/([^/]+)$/);
  if (secMatch) {
    return handlePaidRequest({
      request,
      env,
      routeSpec: ROUTES.secCompany,
      fetchImpl,
      handler: () => getSecCompany(decodeURIComponent(secMatch[1]), {
        form: url.searchParams.get('form') || '',
        limit: url.searchParams.get('limit') || 15,
      }),
    });
  }

  return jsonRes({ error: 'Not found. Visit / or /.well-known/x402.json for available paid x402 endpoints.' }, 404);
}

export default {
  fetch(request, env) {
    return handleFetch(request, env);
  },
};
