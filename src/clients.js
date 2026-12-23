/**
 * Official zero-proxy upstream clients:
 * 1. Cloudflare DoH (MX/SPF/DMARC/provider email verification)
 * 2. USASpending.gov v2 (US Federal Contract Awards)
 * 3. OpenFDA (Drug Recalls & Enforcement)
 * 4. ClinicalTrials.gov v2 (Global Clinical Studies)
 * 5. US SEC EDGAR (Company Submissions & Recent Filings)
 */

const UA = 'x402-Global-Intel/1.0 (bergvictor1999@gmail.com)';
const EMAIL_RE = /^[^\s@]+@([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)$/i;
const ROLE_PREFIXES = new Set([
  'admin', 'billing', 'careers', 'contact', 'hello', 'help', 'hr', 'info', 'jobs',
  'legal', 'mail', 'marketing', 'no-reply', 'noreply', 'office', 'postmaster',
  'privacy', 'sales', 'security', 'support', 'team', 'webmaster',
]);
const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com', 'dispostable.com', 'fakeinbox.com', 'getnada.com', 'guerrillamail.com',
  'maildrop.cc', 'mailinator.com', 'mohmal.com', 'sharklasers.com', 'temp-mail.org',
  'tempmail.com', 'throwawaymail.com', 'trashmail.com', 'yopmail.com',
]);

function httpErr(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function clampLimit(val, fallback, max) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.floor(n), max);
}

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw httpErr(`Upstream HTTP ${res.status} from ${new URL(url).hostname}`, 502);
  return res.json();
}

async function dohQuery(name, type) {
  const data = await fetchJson(
    `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
    { headers: { Accept: 'application/dns-json' } },
  );
  return (data?.Answer || []).map((a) => String(a.data || '').replace(/^"|"$/g, ''));
}

function detectEmailProvider(mxHosts) {
  const joined = mxHosts.join(' ').toLowerCase();
  if (joined.includes('google.com') || joined.includes('googlemail.com')) return 'Google Workspace / Gmail';
  if (joined.includes('outlook.com') || joined.includes('protection.outlook.com')) return 'Microsoft 365';
  if (joined.includes('protonmail.ch') || joined.includes('proton.me')) return 'Proton Mail';
  if (joined.includes('pphosted.com')) return 'Proofpoint';
  if (joined.includes('mimecast.com')) return 'Mimecast';
  if (joined.includes('zoho.com') || joined.includes('zoho.eu')) return 'Zoho Mail';
  if (joined.includes('fastmail.com') || joined.includes('messagingengine.com')) return 'Fastmail';
  if (joined.includes('icloud.com') || joined.includes('apple.com')) return 'Apple iCloud';
  if (joined.includes('yahoodns.net')) return 'Yahoo Mail';
  if (joined.includes('amazonaws.com')) return 'Amazon SES';
  return mxHosts.length ? 'Custom / Self-Hosted' : null;
}

export async function verifyEmail(rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!email) throw httpErr('Missing required query parameter: email', 400);
  const match = EMAIL_RE.exec(email);
  if (!match) {
    return {
      email,
      validSyntax: false,
      deliverability: 'undeliverable',
      reason: 'Invalid email syntax',
    };
  }

  const localPart = email.split('@')[0];
  const domain = match[1];
  const isRoleAccount = ROLE_PREFIXES.has(localPart);
  const isDisposable = DISPOSABLE_DOMAINS.has(domain);

  const [mxRaw, txtRaw, dmarcRaw] = await Promise.all([
    dohQuery(domain, 'MX'),
    dohQuery(domain, 'TXT'),
    dohQuery(`_dmarc.${domain}`, 'TXT'),
  ]);

  const mxRecords = mxRaw
    .map((line) => {
      const parts = line.trim().split(/\s+/);
      return { priority: Number(parts[0]) || 0, host: (parts[1] || parts[0] || '').replace(/\.$/, '') };
    })
    .filter((r) => r.host && r.host !== '.')
    .sort((a, b) => a.priority - b.priority);

  const spfRecord = txtRaw.find((t) => t.toLowerCase().includes('v=spf1')) || null;
  const dmarcRecord = dmarcRaw.find((t) => t.toLowerCase().includes('v=dmarc1')) || null;
  const hasMx = mxRecords.length > 0;
  const deliverability = !hasMx ? 'undeliverable' : isDisposable ? 'risky' : 'deliverable';

  return {
    email,
    domain,
    validSyntax: true,
    hasMx,
    deliverability,
    isDisposable,
    isRoleAccount,
    provider: detectEmailProvider(mxRecords.map((m) => m.host)),
    mxRecords,
    spfPresent: Boolean(spfRecord),
    spfRecord,
    dmarcPresent: Boolean(dmarcRecord),
    dmarcRecord,
  };
}

export async function searchUsSpending({ keyword = '', agency = '', limit = 10 } = {}) {
  const size = clampLimit(limit, 10, 50);
  const filters = { award_type_codes: ['A', 'B', 'C', 'D'] };
  if (keyword.trim()) filters.keywords = [keyword.trim()];
  if (agency.trim()) filters.agencies = [{ type: 'awarding', tier: 'toptier', name: agency.trim() }];

  const data = await fetchJson('https://api.usaspending.gov/api/v2/search/spending_by_award/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: ['Award ID', 'Recipient Name', 'Award Amount', 'Start Date', 'End Date', 'Awarding Agency', 'Description', 'generated_internal_id'],
      filters,
      page: 1,
      limit: size,
      sort: 'Award Amount',
      order: 'desc',
    }),
  });

  const awards = (data?.results || []).map((r) => ({
    awardId: r['Award ID'] || null,
    recipient: r['Recipient Name'] || null,
    amountUsd: r['Award Amount'] ?? null,
    startDate: r['Start Date'] || null,
    endDate: r['End Date'] || null,
    awardingAgency: r['Awarding Agency'] || null,
    description: r.Description || null,
    url: r.generated_internal_id ? `https://www.usaspending.gov/award/${encodeURIComponent(r.generated_internal_id)}` : null,
  }));
  return { count: awards.length, awards };
}

export async function searchFdaEnforcement({ query = '', status = '', classification = '', limit = 10 } = {}) {
  const size = clampLimit(limit, 10, 50);
  const clauses = [];
  if (query.trim()) clauses.push(`(product_description:"${query.trim().replace(/"/g, '')}"+OR+reason_for_recall:"${query.trim().replace(/"/g, '')}")`);
  if (status.trim()) clauses.push(`status:"${status.trim().replace(/"/g, '')}"`);
  if (classification.trim()) clauses.push(`classification:"${classification.trim().replace(/"/g, '')}"`);

  const searchPart = clauses.length ? `search=${encodeURIComponent(clauses.join('+AND+')).replace(/%2B/g, '+')}&` : '';
  const data = await fetchJson(`https://api.fda.gov/drug/enforcement.json?${searchPart}limit=${size}`);
  if (!data) return { count: 0, recalls: [] };

  const recalls = (data.results || []).map((r) => ({
    recallNumber: r.recall_number || null,
    eventId: r.event_id || null,
    status: r.status || null,
    classification: r.classification || null,
    recallingFirm: r.recalling_firm || null,
    country: r.country || null,
    state: r.state || null,
    reportDate: r.report_date || null,
    productDescription: r.product_description || null,
    reasonForRecall: r.reason_for_recall || null,
    distributionPattern: r.distribution_pattern || null,
  }));
  return { count: recalls.length, recalls };
}

export async function searchClinicalTrials({ condition = '', intervention = '', status = '', limit = 10 } = {}) {
  const size = clampLimit(limit, 10, 50);
  const params = new URLSearchParams({ pageSize: String(size) });
  if (condition.trim()) params.set('query.cond', condition.trim());
  if (intervention.trim()) params.set('query.intr', intervention.trim());
  if (status.trim()) params.set('filter.overallStatus', status.trim().toUpperCase());

  const data = await fetchJson(`https://clinicaltrials.gov/api/v2/studies?${params.toString()}`);
  const studies = (data?.studies || []).map((s) => {
    const p = s.protocolSection || {};
    const id = p.identificationModule || {};
    const st = p.statusModule || {};
    const sp = p.sponsorCollaboratorsModule || {};
    const ds = p.designModule || {};
    const cond = p.conditionsModule || {};
    const intr = p.armsInterventionsModule || {};
    return {
      nctId: id.nctId || null,
      title: id.briefTitle || id.officialTitle || null,
      status: st.overallStatus || null,
      phases: ds.phases || [],
      enrollment: ds.enrollmentInfo?.count ?? null,
      sponsor: sp.leadSponsor?.name || null,
      conditions: cond.conditions || [],
      interventions: (intr.interventions || []).map((i) => i.name).filter(Boolean).slice(0, 8),
      startDate: st.startDateStruct?.date || null,
      completionDate: st.primaryCompletionDateStruct?.date || null,
      url: id.nctId ? `https://clinicaltrials.gov/study/${id.nctId}` : null,
    };
  });
  return { count: studies.length, studies };
}

export async function getSecCompany(rawCik, { form = '', limit = 15 } = {}) {
  const digits = String(rawCik || '').replace(/^cik/i, '').trim();
  if (!/^\d{1,10}$/.test(digits)) throw httpErr('CIK must be 1 to 10 numeric digits (e.g. 320193 or 0000320193)', 400);
  const cikPadded = digits.padStart(10, '0');
  const data = await fetchJson(`https://data.sec.gov/submissions/CIK${cikPadded}.json`);
  if (!data) return null;

  const recent = data.filings?.recent || {};
  const forms = recent.form || [];
  const formFilter = form.trim().toUpperCase();
  const maxItems = clampLimit(limit, 15, 50);
  const filings = [];

  for (let i = 0; i < forms.length && filings.length < maxItems; i++) {
    const f = String(forms[i] || '');
    if (formFilter && f.toUpperCase() !== formFilter) continue;
    const acc = String(recent.accessionNumber?.[i] || '');
    const doc = String(recent.primaryDocument?.[i] || '');
    const cikNum = String(Number(cikPadded));
    filings.push({
      form: f,
      filingDate: recent.filingDate?.[i] || null,
      reportDate: recent.reportDate?.[i] || null,
      accessionNumber: acc || null,
      description: recent.primaryDocDescription?.[i] || null,
      documentUrl: acc && doc ? `https://www.sec.gov/Archives/edgar/data/${cikNum}/${acc.replace(/-/g, '')}/${doc}` : null,
    });
  }

  return {
    cik: cikPadded,
    name: data.name || null,
    entityType: data.entityType || null,
    tickers: data.tickers || [],
    exchanges: data.exchanges || [],
    sic: data.sic || null,
    sicDescription: data.sicDescription || null,
    stateOfIncorporation: data.stateOfIncorporation || null,
    fiscalYearEnd: data.fiscalYearEnd || null,
    filingsCount: filings.length,
    filings,
  };
}
