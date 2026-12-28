import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from '../community/node_modules/esbuild/lib/main.js';
const bundle=await build({entryPoints:['worker.mjs'],bundle:true,write:false,format:'esm',plugins:[{name:'test-runtime',setup(b){
 b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'runtime',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export class DurableObject{constructor(ctx){this.ctx=ctx}};export class WorkerEntrypoint{};'}));
}}]});
const {OpenClaw,Model,OwnerConversationJournal}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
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

test('acknowledged text survives a lost container and replays only once per conversation and boot',async()=>{
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(':memory:');
 try{
  const sql={exec(query,...args){const statement=db.prepare(query);return query.startsWith('SELECT')?{toArray:()=>statement.all(...args)}:statement.run(...args);}};
  const journal=new OwnerConversationJournal(sql);
  journal.record('one','first',[{type:'text',text:'My QA marker is maple'},{type:'image_url',image_url:{url:'private bytes'}}],'Maple recorded');
  assert.deepEqual(journal.recover('one','first'),[]);
  assert.deepEqual(journal.recover('two','next'),[]);
  const reloaded=new OwnerConversationJournal(sql);
  assert.deepEqual(reloaded.recover('one','next'),[{role:'user',content:'My QA marker is maple'},{role:'assistant',content:'Maple recorded'}]);
  reloaded.record('one','next','Recall?', 'maple');
  assert.deepEqual(reloaded.recover('one','next'),[]);
  for(let i=0;i<20;i++)reloaded.record('one','next','prompt '+i,'x'.repeat(5000));
  const replay=reloaded.recover('one','third');
  assert.ok(replay.map(x=>x.content).join('').length<=16000);
  assert.equal(db.prepare('SELECT count(*) AS n FROM owner_turns').get().n,12);
 }finally{db.close();}
});
