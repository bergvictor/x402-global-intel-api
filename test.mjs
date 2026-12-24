import test from 'node:test';
import assert from 'node:assert/strict';
import { handleFetch } from './src/worker.js';

const TEST_ENV = {
  NETWORK: 'eip155:8453',
  USDC_ASSET: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
  PAY_TO: '0xb7101421A2275B6C6c19F4bB4513c348337bBdfa',
  FACILITATOR_URL: 'https://facilitator.example.test',
};

const VALID_HEADER = btoa(JSON.stringify({ x402Version: 2, scheme: 'exact', network: 'eip155:8453', payload: { sig: 'ok' } }));

function makePaidFacilitator(calls = []) {
  return async (url) => {
    calls.push(url);
    if (url.endsWith('/verify')) return new Response(JSON.stringify({ isValid: true, payer: '0x1111' }), { status: 200 });
    if (url.endsWith('/settle')) return new Response(JSON.stringify({ success: true, txHash: '0xpaid123' }), { status: 200 });
    throw new Error(`Unexpected facilitator call: ${url}`);
  };
}

test('Discovery endpoints return 200 without payment', async () => {
  for (const p of ['/', '/.well-known/x402', '/.well-known/x402.json', '/.well-known/agent-card.json', '/.well-known/agent.json', '/openapi.json', '/llms.txt', '/favicon.svg', '/health']) {
    const res = await handleFetch(new Request(`https://api.example.workers.dev${p}`), TEST_ENV);
    assert.equal(res.status, 200, `Expected 200 for ${p}`);
  }
  const disc = await (await handleFetch(new Request('https://api.example.workers.dev/.well-known/x402.json'), TEST_ENV)).json();
  assert.equal(disc.payTo, TEST_ENV.PAY_TO);
  assert.equal(disc.endpoints.length, 5);

  const listRes = await handleFetch(new Request('https://api.example.workers.dev/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  }), TEST_ENV);
  assert.equal((await listRes.json()).result.tools.length, 6);

  const unpaid = await handleFetch(new Request('https://api.example.workers.dev/mcp', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'verify_email', arguments: { email: 'support@stripe.com' } } }),
  }), TEST_ENV);
  assert.equal(unpaid.status, 402);
});

test('Unpaid request returns 402 with x402 v2 Bazaar metadata & PAYMENT-REQUIRED header', async () => {
  const res = await handleFetch(new Request('https://api.example.workers.dev/v1/sec/company/320193'), TEST_ENV);
  assert.equal(res.status, 402);
  assert.ok(res.headers.get('PAYMENT-REQUIRED'));
  const body = await res.json();
  assert.equal(body.x402Version, 2);
  assert.equal(body.accepts[0].network, 'eip155:8453');
  assert.equal(body.accepts[0].payTo, TEST_ENV.PAY_TO);
  assert.equal(body.accepts[0].amount, '20000');
  assert.ok(body.extensions?.bazaar?.schema?.properties?.input);
});

test('Invalid facilitator signature rejects fail-closed with 402 without calling /settle', async () => {
  const calls = [];
  const res = await handleFetch(
    new Request('https://api.example.workers.dev/v1/email/verify?email=info@stripe.com', { headers: { 'PAYMENT-SIGNATURE': VALID_HEADER } }),
    TEST_ENV,
    { fetchImpl: async (url) => { calls.push(url); return new Response(JSON.stringify({ isValid: false, invalidReason: 'bad_sig' }), { status: 200 }); } },
  );
  assert.equal(res.status, 402);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].endsWith('/verify'));
});

test('400/404 invalid or nonexistent SEC CIK never settles (fair billing)', async () => {
  const calls = [];
  const noSettle = async (url) => {
    calls.push(url);
    if (url.endsWith('/verify')) return new Response(JSON.stringify({ isValid: true }), { status: 200 });
    throw new Error('Must NOT settle on 400 or 404');
  };
  const r400 = await handleFetch(
    new Request('https://api.example.workers.dev/v1/sec/company/not-a-cik', { headers: { 'X-PAYMENT': VALID_HEADER } }),
    TEST_ENV,
    { fetchImpl: noSettle },
  );
  assert.equal(r400.status, 400);

  const r404 = await handleFetch(
    new Request('https://api.example.workers.dev/v1/sec/company/9999999999', { headers: { 'X-PAYMENT': VALID_HEADER } }),
    TEST_ENV,
    { fetchImpl: noSettle },
  );
  assert.equal(r404.status, 404);
  assert.equal(calls.filter((u) => u.endsWith('/settle')).length, 0);
});

test('All 5 paid endpoints verify, fetch live official upstream data, and settle', async () => {
  const endpoints = [
    ['/v1/email/verify?email=support@stripe.com', (d) => assert.equal(d.hasMx, true) || assert.equal(d.isRoleAccount, true)],
    ['/v1/us/spending?keyword=cloud&limit=2', (d) => assert.ok(d.count >= 1 && d.awards[0].awardId)],
    ['/v1/fda/enforcement?status=Ongoing&limit=2', (d) => assert.ok(d.count >= 1 && d.recalls[0].recallNumber)],
    ['/v1/trials/search?condition=diabetes&limit=2', (d) => assert.ok(d.count >= 1 && d.studies[0].nctId)],
    ['/v1/sec/company/320193?form=10-K&limit=2', (d) => assert.equal(d.cik, '0000320193') || assert.ok(d.filings.length >= 1)],
  ];
  for (const [path, check] of endpoints) {
    const calls = [];
    const res = await handleFetch(
      new Request(`https://api.example.workers.dev${path}`, { headers: { 'X-PAYMENT': VALID_HEADER } }),
      TEST_ENV,
      { fetchImpl: makePaidFacilitator(calls) },
    );
    assert.equal(res.status, 200, `Failed ${path}`);
    assert.deepEqual(calls.map((u) => u.split('/').pop()), ['verify', 'settle']);
    const data = await res.json();
    check(data);
  }
});
