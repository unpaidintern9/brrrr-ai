import test from 'node:test';
import assert from 'node:assert/strict';
import app from './worker.mjs';
import { analyzeCashPurchase, ToolInputError } from './fast-tools.mjs';
const host='unit.example', origin='https://'+host;
const fixture={group:'Synthetic roster',date:'2026-12-19',expected_count:3,complete:false,members:[
  {number:1,name:'Example Person',review:false},{number:2,name:'Éxample Person',review:true}
]};
let modelCalls=0, rosterReads=0;
const env={HOST:host,AUD:'test-aud',ISSUER:'https://unit.cloudflareaccess.com',OWNER:'owner@example.org',
  OPENCLAW:{fetch:async()=>{modelCalls++;return Response.json({choices:[{message:{content:'Agent response'}}]})}},
  ROSTER:{get:async()=>{rosterReads++;return {size:1024,json:async()=>fixture}}}
};
const ctx={access:{aud:env.AUD,getIdentity:async()=>({email:env.OWNER})}};
function request(path,body,auth=ctx,from=origin) {
  return app.fetch(new Request(origin+path,{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(body)}),env,auth);
}
const scenario={purchasePrice:120000,rehabCost:30000,closingHoldingCost:5000,arv:220000,ltvPct:75,
  refinanceFees:4000,annualInterestPct:6,termYears:30,monthlyRent:2200,vacancyPct:5,
  monthlyOperatingExpenses:500,monthlyReserves:150};
test('cash-purchase deal math independently checked',()=>{
  const result=analyzeCashPurchase(scenario);
  assert.equal(result.totalCashInvested,155000);
  assert.equal(result.grossRefinanceLoan,165000);
  assert.equal(result.netRefinanceCash,161000);
  assert.equal(result.excessBorrowedProceeds,6000);
  assert.equal(result.cashRemainingInDeal,0);
  assert.equal(result.effectiveMonthlyRent,2090);
  assert.equal(result.monthlyNOI,1590);
  assert.equal(result.monthlyPrincipalAndInterest,989.26);
  assert.equal(result.monthlyCashFlowAfterReserves,450.74);
  assert.equal(result.annualCashFlowAfterReserves,5408.88);
  assert.equal(result.dscr,1.6073);
  assert.equal(result.cashOnCashPct,null);
});
test('zero-interest, zero-loan and negative cash flow cases',()=>{
  assert.equal(analyzeCashPurchase({...scenario,annualInterestPct:0}).monthlyPrincipalAndInterest,458.33);
  assert.equal(analyzeCashPurchase({...scenario,ltvPct:0}).dscr,null);
  assert.ok(analyzeCashPurchase({...scenario,monthlyRent:0}).monthlyCashFlowAfterReserves<0);
  assert.equal(analyzeCashPurchase({...scenario,arv:200000}).cashRemainingInDeal,9000);
});
test('reject missing, string, negative, excessive, and unknown finance inputs',()=>{
  const noRent={...scenario};delete noRent.monthlyRent;
  for(const x of [null,[],noRent,{...scenario,ltvPct:101},{...scenario,monthlyRent:'2200'},
    {...scenario,rehabCost:-1},{...scenario,termYears:0},{...scenario,arv:0},{...scenario,loanPayoff:1000}])
    assert.throws(()=>analyzeCashPurchase(x),ToolInputError);
});
test('new routes deny unsigned/wrong owner/cross-origin requests before reading data',async()=>{
  const before=rosterReads;
  for(const [auth,from] of [[{},origin],[{access:{aud:env.AUD,getIdentity:async()=>({email:'someone@example.org'})}},origin],[ctx,'https://evil.example']]){
    assert.equal((await request('/tools/member',{name:'Example Person'},auth,from)).status,403);
    assert.equal((await request('/tools/deal',scenario,auth,from)).status,403);
  }
  assert.equal(rosterReads,before);assert.equal(modelCalls,0);
});
test('owner member route preserves duplicate names and incomplete-data caveats without OpenClaw',async()=>{
  const r=await request('/tools/member',{name:'Example Person'});
  assert.equal(r.status,200);
  assert.equal(r.headers.get('Cache-Control'),'no-store');
  const {result}=await r.json();
  assert.equal(result.total_matches,2);assert.equal(result.source.complete,false);
  assert.match(result.caution,/not prove identity/);assert.equal(modelCalls,0);
});
test('owner deal route works without AI; invalid payload rejected',async()=>{
  const r=await request('/tools/deal',scenario);
  assert.equal(r.status,200);assert.equal((await r.json()).result.monthlyCashFlowAfterReserves,450.74);
  assert.equal((await request('/tools/deal',{})).status,400);
  assert.equal((await request('/tools/member',{name:''})).status,400);
  assert.equal((await request('/tools/member',{name:'x'.repeat(17000)})).status,400);
  assert.equal(modelCalls,0);
});
test('explicit chat member command bypasses OpenClaw but natural-language chat uses it',async()=>{
  let r=await request('/chat',{messages:[{role:'user',content:'/member Example Person'}]});
  assert.equal(r.status,200);assert.match((await r.json()).answer,/entry #1/);
  assert.equal(modelCalls,0);
  r=await request('/chat',{messages:[{role:'user',content:'Explain this property deal'}]});
  assert.equal(r.status,200);assert.equal(modelCalls,1);
});
