import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from '../community/node_modules/esbuild/lib/main.js';
const bundle=await build({entryPoints:['worker.mjs'],bundle:true,write:false,format:'esm',plugins:[{name:'test-runtime',setup(b){
 b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'runtime',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export class DurableObject{constructor(ctx){this.ctx=ctx}};export class WorkerEntrypoint{};'}));
}}]});
const {OpenClaw,Model}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
test('gateway readiness overlaps roster refresh and waits for both',async()=>{
 const log=[];let finish;
 const instance={start:async()=>log.push('start'),ctx:{container:{interceptOutboundHttp:async()=>log.push('intercept')},exports:{Model:()=>({})}},syncRoster:()=>new Promise(r=>{finish=r;log.push('sync')}),readyGateway:async()=>log.push('gateway')};
 let resolved=false;
 const p=OpenClaw.prototype.launch.call(instance).then(()=>{resolved=true});
 await new Promise(r=>setImmediate(r));assert.deepEqual(log,['start','intercept','sync','gateway']);assert.equal(resolved,false);
 finish();await p;assert.equal(resolved,true);
 instance.syncRoster=async()=>{throw Error('roster unavailable')};await assert.rejects(OpenClaw.prototype.launch.call(instance),/roster unavailable/);
});

test('a reconstructed object rearms the container timeout before accepting requests',async()=>{
 const calls=[],gates=[];
 const ctx={container:{running:true,async setInactivityTimeout(ms){calls.push(ms)}},storage:{sql:{exec(){}}},blockConcurrencyWhile(callback){gates.push(callback())}};
 new OpenClaw(ctx,{});
 await Promise.all(gates);
 assert.deepEqual(calls,[3600000]);
 ctx.container.running=false;
 new OpenClaw(ctx,{});
 assert.equal(gates.length,1);
});

test('the owner model proxy delegates MCP exclusively to its configured private binding',async()=>{
 const req=new Request('http://brrrr-model.internal/mcp',{method:'POST',body:'{}'});
 const unavailable=await Model.prototype.fetch.call({env:{}},req);
 assert.equal(unavailable.status,404);
 const response=await Model.prototype.fetch.call({env:{OWNER_TOOLS:{fetch:async forwarded=>{
   assert.equal(forwarded,req);
   return Response.json({fixture:true});
 }}}},req);
 assert.deepEqual(await response.json(),{fixture:true});
});
