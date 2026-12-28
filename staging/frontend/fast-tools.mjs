import { ROSTER_KEY, searchRoster, normalizeName } from './roster.mjs';

export class ToolInputError extends Error {}
function fail(message) { throw new ToolInputError(message); }
function bounded(input, name, max, min = 0) {
  const v = input[name];
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max)
    fail(name + ' must be a number between ' + min + ' and ' + max);
  return v;
}
const dollars = cents => cents / 100;
const money = (input, name) => Math.round(bounded(input, name, 100000000) * 100);
const bps = (input, name) => Math.round(bounded(input, name, 100) * 100);
export function analyzeCashPurchase(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('Provide a deal object.');
  const fields = ['purchasePrice','rehabCost','closingHoldingCost','arv','ltvPct','refinanceFees',
    'annualInterestPct','termYears','monthlyRent','vacancyPct','monthlyOperatingExpenses','monthlyReserves'];
  if (Object.keys(input).some(k => !fields.includes(k))) fail('Unexpected deal field.');
  const price = money(input, 'purchasePrice'), rehab = money(input, 'rehabCost');
  const closingHolding = money(input, 'closingHoldingCost'), arv = money(input, 'arv');
  if (!price || !arv) fail('Purchase price and ARV must be positive.');
  const fees = money(input, 'refinanceFees'), ltv = bps(input, 'ltvPct');
  const annualRate = bps(input, 'annualInterestPct'), months = bounded(input, 'termYears', 50, 1) * 12;
  if (!Number.isInteger(months)) fail('Loan term must resolve to whole months.');
  const rent = money(input, 'monthlyRent'), vacancy = bps(input, 'vacancyPct');
  const expenses = money(input, 'monthlyOperatingExpenses'), reserves = money(input, 'monthlyReserves');
  const total = price + rehab + closingHolding;
  const debt = Math.round(arv * ltv / 10000);
  const net = debt - fees;
  const effectiveRent = Math.round(rent * (10000 - vacancy) / 10000);
  const noi = effectiveRent - expenses;
  const monthlyRate = annualRate / 10000 / 12;
  const payment = debt === 0 ? 0 : Math.round(monthlyRate === 0 ? debt / months :
    debt * monthlyRate / -Math.expm1(-months * Math.log1p(monthlyRate)));
  const cashFlow = noi - payment - reserves;
  const cashLeft = total - net;
  return {
    scenario: 'cash_purchase_fixed_rate_amortizing_refinance',
    currency: 'USD',
    totalCashInvested: dollars(total), grossRefinanceLoan: dollars(debt),
    netRefinanceCash: dollars(net), cashRemainingInDeal: dollars(Math.max(0,cashLeft)),
    excessBorrowedProceeds: dollars(Math.max(0,-cashLeft)),
    effectiveMonthlyRent: dollars(effectiveRent), monthlyNOI: dollars(noi),
    monthlyPrincipalAndInterest: dollars(payment),
    monthlyCashFlowAfterReserves: dollars(cashFlow),
    annualCashFlowAfterReserves: dollars(cashFlow * 12),
    dscr: payment > 0 ? Math.round(noi / payment * 10000) / 10000 : null,
    cashOnCashPct: cashLeft > 0 ? Math.round(cashFlow * 12 / cashLeft * 10000) / 100 : null,
    assumptions: [
      'Cash purchase; no acquisition debt or other loan payoff.',
      'Fixed-rate fully amortizing refinance; no escrow included in loan payment.',
      'Operating expenses should include property taxes, insurance, management and routine expenses; reserves are separate.',
      'ARV, rent, rate, costs and LTV are user-supplied, not verified market facts.',
      'Refinance proceeds are borrowed funds, not profit. No guarantee of appraisal, approval, rent or return.'
    ]
  };
}

const rosterCache=new WeakMap();
export async function lookupRoster(bucket, query) {
  if (typeof query !== 'string' || !query.trim() || query.length > 120) fail('Provide a name of 1–120 characters.');
  // Validate before reading private storage; no model or container is invoked.
  if (!/\p{L}|\p{N}/u.test(query)) fail('Provide a name containing letters or numbers.');
  const cached=rosterCache.get(bucket);
  const obj=await bucket.get(ROSTER_KEY,cached?{onlyIf:{etagDoesNotMatch:cached.etag}}:undefined);
  if(!obj){rosterCache.delete(bucket);throw Error('Saved member list unavailable.');}
  if(typeof obj.json!=='function'&&cached&&obj.etag===cached.etag)return searchRoster(cached.roster,query,cached.index);
  if(obj.size>2000000)throw Error('Saved member list exceeds limit.');
  const roster=await obj.json(),exact=new Map(),rows=[];
  for(const member of roster.members){
    if(typeof member.name!=='string')continue;
    const name=normalizeName(member.name);
    if(!exact.has(name))exact.set(name,[]);
    exact.get(name).push(member);rows.push([name,member]);
  }
  const index={exact,rows};
  if(obj.etag)rosterCache.set(bucket,{etag:obj.etag,roster,index});
  return searchRoster(roster,query,index);
}

export function formatRoster(result) {
  const source = result.source;
  const lines = [
    result.match_type === 'exact_normalized_name' ? 'Exact normalized-name match in the saved roster.' :
      result.match_type === 'possible_name_match' ? 'Possible name match in the saved roster.' : 'No name match in the saved roster.',
    ...result.matches.map(m => `• ${m.name} (entry #${m.number})${m.review ? ' — review flagged' : ''}`),
    `${result.total_matches} match(es)${result.truncated ? '; showing first 25' : ''}.`,
    `Source: ${source.group || 'BIA member roster'}, ${source.date || 'date unavailable'}; ${source.entry_count} saved entries${source.expected_count ? ' of ' + source.expected_count + ' expected' : ''}.`,
    result.caution
  ];
  return lines.join('\n');
}

export async function readToolJSON(req) {
  const limit = 16384;
  if (Number(req.headers.get('Content-Length')) > limit || !req.body) fail('Tool request too large or missing.');
  const reader = req.body.getReader(), decoder = new TextDecoder();
  let size = 0, raw = '';
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); fail('Tool request too large.'); }
    raw += decoder.decode(value, {stream:true});
  }
  try { return JSON.parse(raw + decoder.decode()); } catch { fail('Invalid JSON.'); }
}
