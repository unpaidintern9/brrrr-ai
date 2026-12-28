import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,copyFile,cp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {createServer} from 'node:net';
import {generateKeyPair,exportJWK,SignJWT} from 'jose';
const delay=n=>new Promise(r=>setTimeout(r,n));
test('signed member entry point, durable reports, isolation, publication and restart',async()=>{
  const tmp=await mkdtemp(path.join(tmpdir(),'brrrr-stage-'));
  const portServer=createServer();portServer.listen(0,'127.0.0.1');await once(portServer,'listening');const port=portServer.address().port;await new Promise(r=>portServer.close(r));
  const issuer='https://stage.cloudflareaccess.com',host='community.test';
  const {privateKey,publicKey}=await generateKeyPair('RS256');
  const pub={...await exportJWK(publicKey),kid:'fixture',alg:'RS256'};
  const sign=sub=>new SignJWT({email:sub+'@example.org'}).setProtectedHeader({alg:'RS256',kid:'fixture'}).setIssuedAt().setSubject(sub).setIssuer(issuer).setAudience('local').setExpirationTime('10m').sign(privateKey);
  await mkdir(tmp+'/data');await copyFile('dist/worker.mjs',tmp+'/worker.mjs');
  await writeFile(tmp+'/edge.js','export default {fetch(r,e){if(new URL(r.url).pathname==="/fixture-owner-binding")return e.OWNER.fetch(new Request("https://private/mcp",r));return e.APP.fetch(new Request("https://community.test"+new URL(r.url).pathname,r))}}');
  // Only the configured official host may return a research fixture.
  await writeFile(tmp+'/jwks.js',`export default {fetch(request){
    const url=new URL(request.url);
    if(url.href===${JSON.stringify(issuer+'/cdn-cgi/access/certs')})return Response.json(${JSON.stringify({keys:[pub]})});
    if(url.hostname==='services.arcgis.com')return Response.json({features:[{attributes:{ID:'10001'}}]});
    if(url.hostname==='geocoding.geo.census.gov')return Response.redirect('https://example.org/unapproved');
    return new Response(null,{status:404});
  }}`);
  const module=(file)=>'(compatibilityDate="2026-12-01",modules=[(name="index.js",esModule=embed "'+file+'")]';
  const extras=process.env.BRRRR_SIDECARS==='1';
  const privateServices=extras?'(name="search",external=(address="127.0.0.1:18483",http=())),(name="rank",external=(address="127.0.0.1:18484",http=())),':'';
  const serviceBindings=extras?'(name="SEARCH",service="search"),(name="RANKER",service="rank"),':'';
  await writeFile(tmp+'/test.capnp','using Workerd = import "/workerd/workerd.capnp"; const config :Workerd.Config = (services=['+privateServices+'(name="edge",worker='+module('edge.js')+',bindings=[(name="APP",service="app"),(name="OWNER",service=(name="app",entrypoint="OwnerProjectTools"))])),(name="certs",worker='+module('jwks.js')+')),(name="disk",disk=(path="data",writable=true)),(name="app",worker='+module('worker.mjs')+',globalOutbound="certs",durableObjectStorage=(localDisk="disk"),durableObjectNamespaces=[(className="Workspace",uniqueKey="testws",enableSql=true),(className="ProviderLimiter",uniqueKey="testprovider",enableSql=true)],bindings=['+serviceBindings+'(name="HOST",text="community.test"),(name="AUD",text="local"),(name="ISSUER",text="'+issuer+'"),(name="STAFF_SUBJECTS",text="staff"),(name="WORKSPACES",durableObjectNamespace="Workspace"),(name="PROVIDERS",durableObjectNamespace="ProviderLimiter")]))],sockets=[(name="http",address="127.0.0.1:'+port+'",http=(),service="edge")]);');
  const binary=(await import('workerd')).default.default;
  let proc,log='';
  async function start(){
    proc=spawn(process.env.WORKERD_BINARY||binary,['serve','test.capnp'],{cwd:tmp});
    proc.stderr.on('data',b=>log+=b);proc.stdout.resume();
    for(let i=0;i<60;i++){if(proc.exitCode!==null)throw Error(log);try{await fetch('http://127.0.0.1:'+port);return;}catch{}await delay(100);}
    throw Error(log||'Runtime startup timeout');
  }
  async function stop(){if(proc&&proc.exitCode===null&&!proc.signalCode){const end=once(proc,'exit');proc.kill();await end;}}
  async function post(route,body,sub='one'){
    const headers={'Content-Type':'application/json',Origin:'https://'+host};
    if(sub)headers['Cf-Access-Jwt-Assertion']=await sign(sub);
    return fetch('http://127.0.0.1:'+port+'/'+route,{method:'POST',headers,body:JSON.stringify(body)});
  }
  try{
    await start();assert.equal((await post('portfolio',{},'')).status,403);
    const research=await post('research',{provider:'hud',zip:'10001'});
    assert.equal(research.status,200);
    const observation=await research.json();
    assert.equal(observation.facts[0].ID,'10001');
    assert.equal(new URL(observation.source).hostname,'services.arcgis.com');
    const redirected=await post('research',{provider:'census',address:'Synthetic QA street'});
    assert.equal(redirected.status,502);
    assert.match((await redirected.json()).error,/HTTP 302/);
    const data='synthetic document bytes';
    const up=await fetch('http://127.0.0.1:'+port+'/files',{method:'POST',headers:{'Cf-Access-Jwt-Assertion':await sign('one'),Origin:'https://'+host,'Content-Type':'application/pdf','X-File-Name':encodeURIComponent('QA estimate.pdf')},body:data});
    assert.equal(up.status,201,log);const file=(await up.json()).id;
    const get=async sub=>fetch('http://127.0.0.1:'+port+'/files/'+file,{headers:{'Cf-Access-Jwt-Assertion':await sign(sub)}});
    assert.equal(await(await get('one')).text(),data);assert.equal((await get('two')).status,404);
    const library=await(await post('files/list',{})).json();
    assert.equal(library.files[0].id,file);
    assert.equal(library.files[0].name,'QA estimate.pdf');
    assert.deepEqual((await(await post('files/list',{},'two')).json()).files,[]);
    const note={requestId:'n',project:'house',text:'Observe stairs',source:'visit'};
    const writes=await Promise.all([post('notes',note),post('notes',note)]);
    for(const r of writes)assert.equal(r.status,201,log);
    assert.equal((await post('notes',{...note,text:'changed'})).status,409);
    assert.equal((await(await post('history',{project:'house'})).json()).length,1);
    assert.deepEqual(await(await post('portfolio',{},'two')).json(),[]);
    const doc={requestId:'d',title:'Receipt',source:'Member upload',body:'Staircase oak plank receipt.'};
    assert.equal((await post('documents',doc)).status,201);
    assert.equal((await post('academy/publish',{...doc,authorizedForAcademy:true})).status,403);
    assert.equal((await(await post('search',{query:'plank'},'two')).json()).evidence.length,0);
    assert.equal((await(await post('search',{query:'plank'})).json()).evidence.length,1);
    assert.equal((await post('academy/publish',{...doc,authorizedForAcademy:true},'staff')).status,201);
    assert.equal((await(await post('search',{query:'plank'},'two')).json()).evidence[0].scope,'academy');
    const citation={scope:'private',doc:'d',fragment:1};
    assert.equal((await post('knowledge/context',citation,'two')).status,404);
    assert.equal((await(await post('knowledge/context',citation)).json()).evidence[0].source,'Member upload');
    assert.equal((await(await post('knowledge/context',{...citation,scope:'academy'},'two')).json()).evidence[0].scope,'academy');
    if(extras){
      const ranked=await(await post('search',{query:'plank'})).json();assert.equal(ranked.evidence.length,2);
      const discovery=await post('discovery',{query:'housing construction costs'});assert.equal(discovery.status,200);
      const result=await discovery.json();assert.ok(result.results.length>0&&result.results[0].retrievedAt);
    }
    const tools=await(await post('mcp',{jsonrpc:'2.0',id:1,method:'tools/list'})).json();
    assert.ok(tools.result.tools.some(x=>x.name==='deal'));
    const viaOwner=(method,params)=>post('fixture-owner-binding',{jsonrpc:'2.0',id:7,method,params},'');
    const nativeTools=await(await viaOwner('tools/list')).json();
    assert.equal(nativeTools.result.tools.length,15);
    const nativeWrite=await(await viaOwner('tools/call',{name:'lead',arguments:{project:'owner-project',requestId:'l1',text:'Synthetic owner observation',source:'QA'}})).json();
    assert.equal(nativeWrite.result.isError,false);
    const ownerProjects=await(await viaOwner('tools/call',{name:'portfolio',arguments:{}})).json();
    assert.deepEqual(JSON.parse(ownerProjects.result.content[0].text).map(x=>x.project),['owner-project']);
    assert.deepEqual((await(await post('portfolio',{})).json()).map(x=>x.project),['house']);
    const req={project:'house',requestId:'workflow',prompt:'List my projects'};
    const workflow=await(await post('assistant',req)).json();assert.equal(workflow.results[0].output[0].project,'house');
    const streamRun=await(await post('assistant/stream',req)).text();assert.match(streamRun,/event: result/);
    assert.equal((await post('assistant',{...req,prompt:'Show my portfolio'})).status,409);
    const memberTwo=await(await post('assistant',req,'two')).json();assert.deepEqual(memberTwo.results[0].output,[]);
    const job={requestId:'j',project:'house'};
    assert.equal((await post('reports',job)).status,202);
    await stop();await cp(tmp+'/data',tmp+'/backup',{recursive:true});await rm(tmp+'/data',{recursive:true});await cp(tmp+'/backup',tmp+'/data',{recursive:true});await start();
    assert.equal(await(await get('one')).text(),data);
    const stream=await post('reports/stream',job);assert.match(await stream.text(),/complete/);
    assert.equal((await(await post('reports/status',job)).json()).result.entries.length,1);
    assert.equal((await post('reports/status',job,'two')).status,404);
    // Concurrent requests from the same member must share the daily allowance.
    let statuses=[];
    for(let batch=0;batch<9&&!statuses.includes(429);batch++){
      statuses=(await Promise.all(Array.from({length:8},()=>post('assistant',req,'quota-test')))).map(r=>r.status);
      assert.ok(statuses.every(status=>status===200||status===429));
    }
    assert.ok(statuses.includes(429));
    assert.equal((await post('assistant',req,'fresh-member')).status,200);
  }finally{await stop();await rm(tmp,{recursive:true,force:true});}
});
