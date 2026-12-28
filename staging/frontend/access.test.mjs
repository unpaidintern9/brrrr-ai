import test from 'node:test';
import assert from 'node:assert/strict';
import app from './worker.mjs';

const host='brrrr-ai.gilmer-research-dev.workers.dev';
const env={HOST:host,AUD:'test-app',ISSUER:'https://unit.cloudflareaccess.com',OWNER:'owner@example.org'};
const request=()=>new Request('https://'+host+'/');
const access=(aud='test-app',email='owner@example.org')=>({access:{aud,getIdentity:async()=>({email})}});

test('Cloudflare-authenticated owner opens the page without a JWT header or certificate fetch',async()=>{
  const previous=globalThis.fetch;
  globalThis.fetch=()=>{throw Error('Unexpected network request')};
  try{
    const response=await app.fetch(request(),env,access());
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type'),/text\/html/);
    assert.match(await response.text(),/BRRRR/);
  }finally{globalThis.fetch=previous}
});
test('identity comparison preserves case-insensitive email matching',async()=>{
  assert.equal((await app.fetch(request(),env,access('test-app','OWNER@EXAMPLE.ORG'))).status,200);
});
test('missing authentication, wrong audience, wrong owner and unavailable identity remain denied',async()=>{
  for(const ctx of [undefined,{},access('other-app'),access('test-app','other@example.org'),access('test-app',''),{access:{aud:'test-app',getIdentity:async()=>{throw Error('Unavailable')}}}]){
    assert.equal((await app.fetch(request(),env,ctx)).status,403);
  }
});
test('request headers cannot substitute for Cloudflare invocation context',async()=>{
  const req=new Request('https://'+host+'/',{headers:{'Cf-Access-Authenticated-User-Email':'owner@example.org'}});
  assert.equal((await app.fetch(req,env,{})).status,403);
});
test('authorized owner still reaches the existing members page',async()=>{
  const response=await app.fetch(new Request('https://'+host+'/members'),env,access());
  assert.equal(response.status,200);
  assert.match(await response.text(),/member/i);
});
