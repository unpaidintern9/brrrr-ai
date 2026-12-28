import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import {configuration,agentInstructions,ownerToolAdapter} from './config.mjs';
import {ROSTER_KEY,rosterGuidance,syncProgram} from './roster.mjs';
const CONTAINER_IDLE_TIMEOUT_MS=60*60*1000;
const MODEL='@cf/qwen/qwen3.8-27b';
const reply=(x,status=200)=>Response.json(x,{status,headers:{'Cache-Control':'no-store'}});
export class Model extends WorkerEntrypoint {
 async fetch(req){
  const u=new URL(req.url);
  if(u.pathname==='/mcp'&&req.method==='POST'&&this.env.OWNER_TOOLS)return this.env.OWNER_TOOLS.fetch(req);
  if(u.pathname==='/bia-members'&&req.method==='GET'){const object=await this.env.STATE.get(ROSTER_KEY);return object?new Response(object.body,{headers:{'Content-Type':'application/json','Cache-Control':'no-store'}}):reply({error:'Member list unavailable'},404);}
  if(u.pathname==='/restore'&&req.method==='GET'){
   const pointer=await this.env.STATE.get('openclaw/latest.json');
   if(!pointer)return reply({error:'No backup'},404);
   const {key,through=0,sha256}=await pointer.json();
   if(!/^openclaw\/(?:backups\/\d+|recovery\/turn-[01])\.tgz$/.test(key))return reply({error:'Invalid archive reference'},503);
   const archive=await this.env.STATE.get(key);
   if(!archive)return reply({error:'Backup missing'},503);
   return new Response(archive.body,{headers:{'X-Archive-Through':String(through),'X-Archive-SHA256':sha256||''}});
  }
  if(u.pathname!='/v1/chat/completions'||req.method!=='POST')return reply({error:'Unknown model route'},404);
  const input=await req.json();
  delete input.model;
  input.chat_template_kwargs={enable_thinking:false};
  input.max_completion_tokens=Math.min(input.max_completion_tokens||input.max_tokens||4096,8192);
  delete input.max_tokens;
  const began=Date.now();const stub=this.env.OPENCLAW.get(this.env.OPENCLAW.idFromName('brrrr-single-user'));
  await stub.recordModel({phase:'calling',stream:!!input.stream,messages:input.messages?.length,tools:input.tools?.length});
  let out;try{out=await this.env.AI.run(MODEL,input);await stub.recordModel({phase:'returned',ms:Date.now()-began,type:out?.constructor?.name,promptTokens:out?.usage?.prompt_tokens??null,completionTokens:out?.usage?.completion_tokens??null});}catch(e){await stub.recordModel({phase:'failed',error:String(e)});return reply({error:{message:String(e),type:'provider_error'}},502);}
  if(input.stream && out instanceof ReadableStream)return new Response(out,{headers:{'Content-Type':'text/event-stream','Cache-Control':'no-store'}});
  return reply(out?.result??out);
 }
}
// Recent text allows an acknowledged turn to survive loss of the container before its R2 checkpoint.
export class OwnerConversationJournal {
 constructor(sql){
  this.sql=sql;
  sql.exec('CREATE TABLE IF NOT EXISTS owner_turns(seq INTEGER PRIMARY KEY,session TEXT NOT NULL,boot TEXT NOT NULL,prompt TEXT NOT NULL,answer TEXT NOT NULL)');
  sql.exec('CREATE INDEX IF NOT EXISTS owner_turns_session ON owner_turns(session,seq)');
 }
 recover(session,boot,through=0){
  const rows=this.sql.exec('SELECT boot,prompt,answer FROM owner_turns WHERE session=? AND seq>? ORDER BY seq DESC LIMIT 12',session,through).toArray();
  if(!rows.length||rows[0].boot===boot)return [];
  const pairs=[];let available=16000;
  for(const row of rows){
   const length=row.prompt.length+row.answer.length;
   if(length>available&&pairs.length)break;
   const prompt=row.prompt.slice(0,6000);
   pairs.unshift([{role:'user',content:prompt},{role:'assistant',content:row.answer.slice(0,available-prompt.length)}]);
   available-=Math.min(length,available);
  }
  return pairs.flat();
 }
 record(session,boot,content,answer){
  const prompt=typeof content==='string'?content:content.filter(x=>x.type==='text').map(x=>x.text).join(' ');
  this.sql.exec('INSERT INTO owner_turns(session,boot,prompt,answer) VALUES(?,?,?,?)',session,boot,prompt.slice(0,6000),answer.slice(0,14000));
  this.sql.exec('DELETE FROM owner_turns WHERE session=? AND seq NOT IN (SELECT seq FROM owner_turns WHERE session=? ORDER BY seq DESC LIMIT 12)',session,session);
 }
}
export class OpenClaw extends DurableObject {
 constructor(ctx,env){
  super(ctx,env);
  this.busy=null;
  this.journal=new OwnerConversationJournal(ctx.storage.sql);
  this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS setup_status (id INTEGER PRIMARY KEY, phase TEXT, detail TEXT)');
  // Cloudflare resets the inactivity timeout when the Durable Object is reconstructed.
  if(ctx.container?.running)ctx.blockConcurrencyWhile(()=>ctx.container.setInactivityTimeout(CONTAINER_IDLE_TIMEOUT_MS));
 }
 async report(phase,detail={}){this.ctx.storage.sql.exec('INSERT OR REPLACE INTO setup_status VALUES (1,?,?)',phase,JSON.stringify(detail));await this.ctx.storage.put('phase',phase);}
 async start(){
  if(!this.starting)this.starting=this.ensureStarted().finally(()=>{this.starting=null;});
  return this.starting;
 }
 async ensureStarted(){
  const incomplete=await this.ctx.storage.get('ownerBootInProgress');
  if(this.ctx.container.running&&!incomplete)return;
  if(this.ctx.container.running)await this.ctx.container.destroy();
  await this.ctx.storage.put('ownerBootInProgress',true);
  try{
   await this.startFresh();
   await this.ctx.storage.delete('ownerBootInProgress');
  }catch(error){
   if(this.ctx.container.running)await this.ctx.container.destroy();
   throw error;
  }
 }
 async startFresh(){
  this.rosterVersion=null;
  const snapshot=await this.ctx.storage.get('snapshot');
  const boot=async useSnapshot=>{
   this.ctx.container.start({...(useSnapshot?{containerSnapshot:snapshot}:{image:'cloudflare/debian-trixie'}),instance:'standard-1',enableInternet:true,entrypoint:['sleep','infinity']});
   await this.ctx.container.setInactivityTimeout(CONTAINER_IDLE_TIMEOUT_MS);
   await this.ctx.container.interceptOutboundHttp('brrrr-model.internal',this.ctx.exports.Model({props:{}}));
   return this.run(['sh','-c','command -v openclaw']);
  };
  let installed;
  try{installed=await boot(!!snapshot);}catch(e){
   if(!snapshot)throw e;
   try{await this.ctx.container.destroy();}catch{}
   installed=await boot(false);
  }
  if(installed.code!==0){
   const r=await this.run(['sh','-c','apt-get update -qq && apt-get install -y -qq git ca-certificates >/tmp/brrrr-apt.log 2>&1 && npm install -g openclaw@2026.12.15 >/tmp/brrrr-install.log 2>&1']);
   if(r.code)throw Error('OpenClaw runtime installation failed');
  }
  // R2 is the durable recovery source even when an older snapshot was selected.
  const pointer=await this.env.STATE.head('openclaw/latest.json');
  if(!pointer&&await this.ctx.storage.get('backupKey'))throw Error('Workspace backup pointer missing');
  let restoredThrough=0;
  if(pointer){
   const restore=`const fs=require('node:fs'),cp=require('node:child_process'),crypto=require('node:crypto');
    (async()=>{
     const r=await fetch('http://brrrr-model.internal/restore',{signal:AbortSignal.timeout(60000)});
     if(!r.ok)throw Error('Archive unavailable');
     const bytes=Buffer.from(await r.arrayBuffer()),sum=r.headers.get('X-Archive-SHA256');
     if(sum&&crypto.createHash('sha256').update(bytes).digest('hex')!==sum)throw Error('Archive checksum mismatch');
     const tmp=fs.mkdtempSync('/root/.restore-'),file=tmp+'/archive.tgz';
     try{
      fs.writeFileSync(file,bytes,{mode:0o600});
      cp.execFileSync('tar',['-xzf',file,'-C',tmp]);
      cp.execFileSync('tar',['-C',tmp,'-dzf',file],{stdio:'ignore'});
      if(!fs.statSync(tmp+'/.openclaw').isDirectory())throw Error('Invalid workspace');
      if(fs.existsSync('/root/.openclaw'))fs.renameSync('/root/.openclaw',tmp+'/previous');
      try{fs.renameSync(tmp+'/.openclaw','/root/.openclaw');}
      catch(error){if(fs.existsSync(tmp+'/previous'))fs.renameSync(tmp+'/previous','/root/.openclaw');throw error;}
      console.log(Number(r.headers.get('X-Archive-Through'))||0);
     }finally{fs.rmSync(tmp,{force:true,recursive:true});}
    })().catch(()=>{process.exitCode=1;});`;
   const r=await this.run(['node','-e',restore]);
   if(r.code)throw Error('Workspace restore failed');
   restoredThrough=Number(r.stdout.trim())||0;
  }
  await this.ctx.storage.put('restoredThrough',restoredThrough);
  await this.ctx.storage.put('journalBoot',crypto.randomUUID());
  await this.ctx.storage.delete('gatewayPid');
  await this.configureRunning(!!pointer);
  await this.ctx.storage.setAlarm(Date.now()+10*60*1000);
 }
 async run(argv,options={}){
  const p=await this.ctx.container.exec(argv,{env:{HOME:'/root',NODE_OPTIONS:'--max-old-space-size=3072'},...options});
  const r=await p.output();return {code:r.exitCode,stdout:new TextDecoder().decode(r.stdout),stderr:new TextDecoder().decode(r.stderr)};
 }
 async install(){
  await this.start();
  await this.report('installing');
  const r=await this.run(['sh','-c','apt-get update -qq && apt-get install -y -qq git ca-certificates >/tmp/brrrr-apt.log 2>&1 && npm install -g openclaw@2026.12.15 >/tmp/brrrr-install.log 2>&1 && openclaw --version']);
  await this.ctx.storage.put('installation',{...r,at:new Date().toISOString()});
  await this.report(r.code===0?'installed':'install-failed',r);
  if(r.code===0){const s=await this.ctx.container.snapshotContainer({name:'brrrr-openclaw-installed'});await this.ctx.storage.put('snapshot',s);}
 }
 async alarm(){if(!this.ctx.container.running)return; if(this.active){await this.ctx.storage.setAlarm(Date.now()+600000);return;} try{if(await this.ctx.storage.get('gatewayToken'))await this.checkpoint(true);else await this.ctx.container.destroy();}catch(e){await this.report('backup-failed',{error:String(e)});await this.ctx.storage.setAlarm(Date.now()+60000);}}
 async recordModel(value){await this.ctx.storage.put('modelStatus',value);}
 async configure(){await this.start();return this.configureRunning();}
 async configureRunning(restored=false){
  let token=await this.ctx.storage.get('gatewayToken');
  if(!token&&restored){
   // An R2-only recovery must retain the verified archive's gateway identity.
   const saved=await this.run(['node','-e',`const fs=require('node:fs');const auth=JSON.parse(fs.readFileSync('/root/.openclaw/openclaw.json','utf8')).gateway?.auth;if(auth?.mode!=='token'||typeof auth.token!=='string'||!auth.token.trim()||auth.token.length>4096)process.exit(1);process.stdout.write(auth.token);`]);
   if(saved.code||!saved.stdout)throw Error('Restored gateway configuration is incomplete');
   token=saved.stdout;
   await this.ctx.storage.put('gatewayToken',token);
  }
  if(!token){token=crypto.randomUUID()+crypto.randomUUID();await this.ctx.storage.put('gatewayToken',token);}
  const config=configuration(token,!!this.env.OWNER_TOOLS);
  const encoded=JSON.stringify(config);
  const revision=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode('2026.12.15:'+encoded))),x=>x.toString(16).padStart(2,'0')).join('');
  const script=`const fs=require('node:fs'),dir='/root/.openclaw';fs.mkdirSync(dir+'/workspace',{recursive:true});const path=dir+'/openclaw.json';const expected=${JSON.stringify(encoded)};const same=fs.existsSync(path)&&fs.readFileSync(path,'utf8')===expected;if(!same)fs.writeFileSync(path,expected,{mode:0o600});${this.env.OWNER_TOOLS?"fs.writeFileSync(dir+'/brrrr-mcp.mjs',"+JSON.stringify(ownerToolAdapter)+",{mode:0o600});":""}if(!fs.existsSync(dir+'/workspace/AGENTS.md'))fs.writeFileSync(dir+'/workspace/AGENTS.md',${JSON.stringify(agentInstructions+"\n"+rosterGuidance+"\n")});console.log(same?'unchanged':'updated');`;
  const written=await this.run(['node','-e',script]);
  if(written.code)throw Error('Configuration write failed');
  if(written.stdout.trim()==='unchanged'&&await this.ctx.storage.get('validatedConfigRevision')===revision)return {code:0};
  const checked=await this.run(['openclaw','config','validate','--json']);
  await this.report(checked.code===0?'configured':'config-failed',checked);
  if(checked.code!==0)throw Error('Invalid OpenClaw configuration');
  await this.ctx.storage.put('validatedConfigRevision',revision);
  return checked;
 }
 async syncRoster(){
  const object=await this.env.STATE.head(ROSTER_KEY);
  if(!object)throw Error('Saved member list unavailable');
  if(this.rosterVersion===object.etag)return;
  const result=await this.run(['node','-e',syncProgram]);
  if(result.code!==0)throw Error('Member list workspace sync failed');
  this.rosterVersion=object.etag;
  await this.ctx.storage.put('rosterSync',{etag:object.etag,at:new Date().toISOString(),...JSON.parse(result.stdout)});
 }
 async launch(){
  await this.start();
  await this.ctx.container.interceptOutboundHttp('brrrr-model.internal',this.ctx.exports.Model({props:{}}));
  const results=await Promise.allSettled([this.syncRoster(),this.readyGateway()]);
  for(const result of results)if(result.status==='rejected')throw result.reason;
  return true;
 }
 async readyGateway(){
  const port=this.ctx.container.getTcpPort(18789);
  try{const r=await port.fetch('http://container/readyz',{signal:AbortSignal.timeout(2000)});if(r.ok&&(r.headers.get('content-type')||'').includes('json'))return true;}catch{}
  if(!this.launching){
   this.launching=(async()=>{
    const pid=await this.ctx.storage.get('gatewayPid');
    const alive=pid&&(await this.run(['sh','-c',`kill -0 ${Number(pid)} 2>/dev/null`])).code===0;
    if(!alive){
     const p=await this.ctx.container.exec(['sh','-c','exec openclaw gateway run --bind lan --port 18789 >/tmp/brrrr-gateway.log 2>&1'],{env:{HOME:'/root',NODE_OPTIONS:'--max-old-space-size=3072'},stdout:'ignore',stderr:'ignore'});
     await this.ctx.storage.put('gatewayPid',p.pid);
    }
    const deadline=Date.now()+120000;
    while(Date.now()<deadline){
     try{const r=await port.fetch('http://container/readyz',{signal:AbortSignal.timeout(2000)});if(r.ok&&(r.headers.get('content-type')||'').includes('json')){await this.report('ready');return true;}}catch{}
     await new Promise(r=>setTimeout(r,1000));
    }
    throw Error('OpenClaw did not become ready');
   })().finally(()=>{this.launching=null;});
  }
  return this.launching;
 }
 async checkpoint(stop=false){
  if(this.checkpointing)return this.checkpointing;
  this.checkpointing=this.saveAndStop(stop).finally(()=>{this.checkpointing=null;});
  return this.checkpointing;
 }
 async saveAndStop(stop=false){
  if(this.active)throw Error('Cannot checkpoint an active turn');
  const key=await this.archiveWorkspace(false);
  const snapshot=await this.ctx.container.snapshotContainer({name:'brrrr-openclaw-checkpoint'});
  await this.ctx.storage.put('snapshot',snapshot);
  await this.ctx.storage.put('backupKey',key);
  if(stop){await this.ctx.container.destroy();await this.ctx.storage.deleteAlarm();await this.report('sleeping',{backup:key});}
  return {backup:key,snapshot:true,sleeping:stop};
 }
 async archiveWorkspace(recent){
  const pid=await this.ctx.storage.get('gatewayPid');
  if(pid&&!recent){
   const r=await this.run(['sh','-c',`kill -TERM ${Number(pid)} 2>/dev/null || true; for n in $(seq 1 30); do kill -0 ${Number(pid)} 2>/dev/null || exit 0; sleep 1; done; exit 1`]);
   if(r.code)throw Error('Gateway did not stop; backup postponed');
   await this.ctx.storage.delete('gatewayPid');
  }
  // OpenClaw's native online backup captures live SQLite state without restarting the gateway.
  // Repack its verified state tree in the archive layout supported by the rollback release.
  const online=`const fs=require('node:fs'),cp=require('node:child_process'),path=require('node:path');
   const tmp=fs.mkdtempSync('/tmp/brrrr-checkpoint-');
   const run=(args)=>JSON.parse(cp.execFileSync('openclaw',args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],maxBuffer:4*1024*1024}));
   try{
    const plan=run(['backup','create','--output',tmp+'/native.tgz','--verify','--json']);
    const state=plan.assets.find(x=>x.kind==='state'&&x.sourcePath==='/root/.openclaw');
    if(!state||plan.assets.some(x=>x.sourcePath!=='/root/.openclaw'&&!x.sourcePath.startsWith('/root/.openclaw/')))throw Error('Unexpected external state');
    if(!plan.verified)throw Error('Backup verification failed');
    const tree=path.resolve(tmp+'/restore',state.archivePath);
    if(!tree.startsWith(tmp+'/restore/')||path.basename(tree)!=='.openclaw')throw Error('Invalid state tree');
    fs.mkdirSync(tmp+'/restore');
    cp.execFileSync('tar',['-C',tmp+'/restore','-xzf',plan.archivePath,'--',state.archivePath],{stdio:'ignore'});
    cp.execFileSync('tar',['-C',tmp+'/restore','-dzf',plan.archivePath,'--',state.archivePath],{stdio:'ignore'});
    cp.execFileSync('tar',['-czf','-','-C',path.dirname(tree),'.openclaw'],{stdio:['ignore',1,'pipe']});
   }finally{fs.rmSync(tmp,{recursive:true,force:true});}`;
  const p=await this.ctx.container.exec(recent?['node','-e',online]:['tar','-czf','-','-C','/root','.openclaw'],{env:{HOME:'/root',NODE_OPTIONS:'--max-old-space-size=3072'}});
  const archive=await p.output();
  if(archive.exitCode!==0)throw Error('Workspace archive failed');
  let key='openclaw/backups/'+Date.now()+'.tgz';
  if(recent){
   const current=await this.env.STATE.get('openclaw/latest.json');
   const prior=current?(await current.json()).key:null;
   key='openclaw/recovery/turn-'+(prior==='openclaw/recovery/turn-0.tgz'?1:0)+'.tgz';
  }
  const digest=await crypto.subtle.digest('SHA-256',archive.stdout);
  const sha256=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  const through=this.ctx.storage.sql.exec('SELECT coalesce(max(seq),0) AS seq FROM owner_turns').one().seq;
  await this.env.STATE.put(key,archive.stdout,{sha256:digest,httpMetadata:{contentType:'application/gzip'}});
  await this.env.STATE.put('openclaw/latest.json',JSON.stringify({key,through,sha256,at:new Date().toISOString(),version:'2026.12.15'}));
  await this.ctx.storage.put('backupKey',key);
  return key;
 }
 async chat(req){
  if(this.checkpointing)await this.checkpointing;
  if(this.active)return reply({error:'An assistant task is still running. Please wait.'},409);
  this.active=true;
  await this.ctx.storage.setAlarm(Date.now()+10*60*1000);
  try{
   const cold=!this.ctx.container.running, began=Date.now();
   await this.launch();
   const readyMs=Date.now()-began;
   console.log(JSON.stringify({operation:'gateway.ready',cold,elapsedMs:readyMs}));
   const input=await req.json();
   const boot=await this.ctx.storage.get('journalBoot')??'existing-container';
   const recovered=this.journal.recover(input.session,boot,await this.ctx.storage.get('restoredThrough')??0);
   await this.ctx.storage.put('lastChatStatus',{status:'started',at:new Date().toISOString()});
   const token=await this.ctx.storage.get('gatewayToken');
   const response=await this.ctx.container.getTcpPort(18789).fetch('http://container/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+token},body:JSON.stringify({model:'openclaw/default',user:'conv:'+input.session,messages:[{role:'system',content:rosterGuidance+'\n'+(input.mode==='review'?'Review the assumptions and uncertainties carefully.':'Answer concisely unless the task needs more detail.')},...recovered,...input.messages],stream:false})});
   const body=await response.text();
   const generationMs=Date.now()-began-readyMs;
   let archiveMs=0;
   if(response.ok){
    const parsed=JSON.parse(body),out=parsed.result??parsed;
    const answer=out.choices?.[0]?.message?.content??out.response;
    if(typeof answer==='string'&&answer.trim()){
     this.ctx.storage.transactionSync(()=>this.journal.record(input.session,boot,input.messages.at(-1).content,answer));
     const archiveStart=Date.now();
     await this.archiveWorkspace(true);
     archiveMs=Date.now()-archiveStart;
    }
   }
   await this.ctx.storage.put('lastChatStatus',{status:response.status,at:new Date().toISOString(),cold,readyMs,generationMs,archiveMs});
   return new Response(body,{status:response.status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
  }finally{this.active=false;await this.ctx.storage.setAlarm(Date.now()+10*60*1000);}
 }
 async fetch(req){
  const u=new URL(req.url);
  if(req.method==='POST'&&u.pathname==='/roster-check'){const {query}=await req.json();if(typeof query!=='string'||!query.trim()||query.length>120)return reply({error:'Invalid name'},400);await this.start();await this.syncRoster();return reply(await this.run(['node','/root/.openclaw/workspace/data/bia-members-search.mjs',query]));}
  if(req.method==='POST'&&u.pathname==='/verify-test'){await this.start();return reply(await this.run(['node','-e',"console.log(require('node:fs').readFileSync('/root/.openclaw/workspace/setup-check.txt','utf8'))"]));}
  if(req.method==='POST'&&u.pathname==='/model-smoke')return reply(await this.run(['node','-e',"fetch('http://brrrr-model.internal/v1/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:'qwen',messages:[{role:'user',content:'Reply only READY'}],stream:false,max_tokens:32}),signal:AbortSignal.timeout(20000)}).then(async r=>console.log(r.status,await r.text())).catch(e=>{console.log(e.message,e.cause?.message);process.exitCode=1})"]));
  if(req.method==='POST'&&u.pathname==='/diagnostics')return reply(await this.run(['sh','-c','tail -c 7000 /tmp/brrrr-gateway.log 2>/dev/null; openclaw models status --json 2>/dev/null']));
  if(req.method==='POST'&&u.pathname==='/configure')return reply(await this.configure());
  if(req.method==='POST'&&u.pathname==='/launch')return reply({ready:await this.launch()});
  if(req.method==='POST'&&u.pathname==='/chat')return this.chat(req);
  if(req.method==='POST'&&u.pathname==='/checkpoint')return reply(this.ctx.container.running?await this.checkpoint(true):{sleeping:true});
  if(u.pathname==='/status')return reply({running:this.ctx.container?.running,phase:await this.ctx.storage.get('phase'),installation:await this.ctx.storage.get('installation'),snapshot:!!await this.ctx.storage.get('snapshot'),backup:await this.ctx.storage.get('backupKey'),model:await this.ctx.storage.get('modelStatus'),active:!!this.active,lastChatStatus:await this.ctx.storage.get('lastChatStatus'),rosterSync:await this.ctx.storage.get('rosterSync')});
  if(req.method==='POST'&&u.pathname==='/install'){
   if(['installing','installed'].includes(await this.ctx.storage.get('phase')))return reply({phase:await this.ctx.storage.get('phase')},202);
   this.ctx.waitUntil(this.install().catch(async e=>{await this.report('install-error',{error:String(e)});}));return reply({phase:'installing'},202);
  }
  if(req.method==='POST'&&u.pathname==='/install-log')return reply(await this.run(['sh','-c','tail -c 6000 /tmp/brrrr-install.log 2>/dev/null']));
  if(req.method==='POST'&&u.pathname==='/sleep'){await this.alarm();return reply({sleeping:true});}
  return reply({error:'Not configured'},503);
 }
}
export class App extends WorkerEntrypoint {
 async fetch(req){if(new URL(req.url).pathname!=='/chat'||req.method!=='POST')return reply({error:'Unknown route'},404);return this.env.OPENCLAW.get(this.env.OPENCLAW.idFromName('brrrr-single-user')).fetch(req);}
}
export default {async fetch(req,env){
 if(!env.SETUP_TOKEN||req.headers.get('Authorization')!=='Bearer '+env.SETUP_TOKEN)return reply({error:'Private workspace'},403);
 try{return await env.OPENCLAW.get(env.OPENCLAW.idFromName('brrrr-single-user')).fetch(req);}catch(e){return reply({setupError:String(e)},500);}
}};

