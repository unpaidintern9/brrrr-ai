import {DurableObject,WorkerEntrypoint} from 'cloudflare:workers';
import {WorkspaceStore,ApiError} from './store.mjs';
import {researchQuery,retrieve} from './research.mjs';
import {gateway,json,failure,ownerProjectMcp} from './api.mjs';
const serve=gateway();
export default { async fetch(request,env,ctx) {
  const started=Date.now(),response=await serve(request,env,ctx);
  console.log(JSON.stringify({operation:'community.request',status:response.status,elapsedMs:Date.now()-started}));
  return response;
}};
export class OwnerProjectTools extends WorkerEntrypoint {
  fetch(request){return ownerProjectMcp(request,this.env);}
}
export class Workspace extends DurableObject {
  constructor(ctx,env){super(ctx,env);this.store=new WorkspaceStore(ctx.storage.sql,fn=>ctx.storage.transactionSync(fn));}
  async fetch(request) {
    try {
      const store=this.store,pathname=new URL(request.url).pathname;
      if(pathname.startsWith('/file/'))return store.file(pathname.slice(6));
      if(pathname==='/file'){
        const bytes=await request.arrayBuffer();
        const digest=await crypto.subtle.digest('SHA-256',bytes);
        const key=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
        return json(store.saveFile(key,request.headers.get('Content-Type'),bytes,decodeURIComponent(request.headers.get('X-File-Name')||'')),201);
      }
      const body=await request.json();
      switch(new URL(request.url).pathname){
        case '/saved-research':return json(store.savedResearch(body));
        case '/workflow':return json(store.workflow(body));
        case '/checkpoint':return json(store.checkpoint(body));
        case '/charge':store.charge(body.units);return json({});
        case '/append':return json(store.append(body));
        case '/history':return json(store.history(body.project,body.after));
        case '/portfolio':return json(store.portfolio());
        case '/files-list':return json(store.files(body.before));
        case '/document':return json(store.document(body));
        case '/context':return json(store.passageContext(body.doc,body.fragment));
        case '/search':return json(store.hybrid(body.query,body.vector));
        case '/missing':return json(store.missing(body.doc));
        case '/index':store.index(body.doc,body.entries);return json({});
        case '/job':return json(store.job(body.requestId));
        case '/audit':return json(store.rows('SELECT seq,action,created FROM audit ORDER BY seq DESC LIMIT 100'));
        case '/enqueue':{
          // Arm before committing the queue row. Cloudflare storage gates order the alarm and write.
          if(await this.ctx.storage.getAlarm()===null)await this.ctx.storage.setAlarm(Date.now()+100);
          return json(store.transaction(()=>store.enqueue(body)));
        }
        default:return json({error:'Unknown workspace operation.'},404);
      }
    }catch(e){return failure(e);}
  }
  async alarm(){
    const key=this.store.pending();if(!key)return;
    // Persist the next wake before work so interruption cannot strand remaining jobs.
    await this.ctx.storage.setAlarm(Date.now()+1000);
    try{this.store.advance();}catch{const n=this.store.jobFailure(key);await this.ctx.storage.setAlarm(Date.now()+Math.min(8000,1000*2**n));}
  }
}
export class ProviderLimiter extends DurableObject {
  async fetch(request){
    try{
      const input=await request.json(),spec=researchQuery(input);
      const reserved=await this.ctx.storage.transaction(async tx=>{
        const now=Date.now();if((await tx.get('next')??0)>now)return false;
        await tx.put('next',now+2000);return true;
      });
      if(!reserved)throw new ApiError(429,'Public provider is busy. Retry later.');
      try{return json(await retrieve(spec));}catch(e){
        if(e.status===429||e.status===503){
          const raw=e.retryAfter||'60',seconds=/^\d+$/.test(raw)?Number(raw):(Date.parse(raw)-Date.now())/1000;
          const until=Date.now()+1000*Math.max(60,Number.isFinite(seconds)?seconds:60);
          await this.ctx.storage.transaction(async tx=>tx.put('next',Math.max(until,await tx.get('next')??0)));
        }
        const status=Number(e.status);
        const detail=Number.isInteger(status)?'HTTP '+status:e instanceof SyntaxError?'non-JSON response':
          ['Provider schema mismatch.','Provider response too large.','Provider returned incomplete data.'].includes(e.message)?e.message:
          ['AbortError','TimeoutError'].includes(e.name)?'timeout':e.name==='TypeError'?'network request failed':'transport error';
        throw new ApiError(status===429?429:502,'Public source '+input.provider+' returned '+detail+'.');
      }
    }catch(e){return failure(e);}
  }
}
