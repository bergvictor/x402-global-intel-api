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
import { handlePaidRequest } from './x402.js';

const SERVICE_TITLE = 'Global Compliance, SEC EDGAR, FDA, Trials & Email Intel x402 API';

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

function jsonRes(obj, status = 200) {
  return new Response(JSON.stringify(obj, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT, PAYMENT-SIGNATURE',
      'Access-Control-Expose-Headers': 'PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE',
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
        'Access-Control-Allow-Methods': 'GET, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, X-PAYMENT, PAYMENT-SIGNATURE',
      },
    });
  }

  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  if (path === '/' || path === '/.well-known/x402.json') return jsonRes(buildDiscovery(url.origin, env));
  if (path === '/favicon.ico' || path === '/favicon.svg') {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#0F172A"/><circle cx="32" cy="32" r="18" fill="none" stroke="#38BDF8" stroke-width="3.5"/><path d="M14 32h36M32 14a26 26 0 0 1 0 36M32 14a26 26 0 0 0 0 36" fill="none" stroke="#22D3EE" stroke-width="2.5"/></svg>';
    return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' } });
  }
  if (path === '/health') return jsonRes({ ok: true, service: 'x402-global-intel-api', network: env.NETWORK || 'eip155:8453' });
  if (path === '/openapi.json') return jsonRes(buildOpenApi(url.origin, env));
  if (path === '/.well-known/agent-card.json') {
    return jsonRes({
      name: SERVICE_TITLE,
      description: 'Pay-per-call Base Mainnet USDC API via x402 for DNS email verification, USASpending federal awards, OpenFDA recalls, ClinicalTrials.gov v2, and SEC EDGAR filings.',
      url: url.origin,
      version: '1.0.0',
      capabilities: { x402: true, network: env.NETWORK || 'eip155:8453', asset: env.USDC_ASSET, payTo: env.PAY_TO },
      skills: Object.values(ROUTES).map((r) => ({ id: r.path, name: r.path, description: r.description, priceUsdc: r.priceUsd })),
    });
  }
  if (path === '/llms.txt') {
    const lines = [
      `# ${SERVICE_TITLE}`,
      `Base URL: ${url.origin}`,
      `Payment Protocol: x402 v2 (HTTP 402, Base Mainnet USDC to ${env.PAY_TO})`,
      `Discovery JSON: ${url.origin}/.well-known/x402.json`,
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
