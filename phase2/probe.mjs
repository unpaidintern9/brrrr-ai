import application,{Workspace,ProviderLimiter} from '../community/worker.mjs';
import {embeddings} from '../community/semantic.mjs';
export {Workspace,ProviderLimiter};
export default {...application,async scheduled(event,env){
 if(Date.now()>PROBE_EXPIRES)return;
 const ws=env.WORKSPACES.getByName('qa:phase2-components-01');
 const call=async(path,body)=>{const r=await ws.fetch('https://internal/'+path,{method:'POST',body:JSON.stringify(body)});if(!r.ok)throw Error(path+' '+r.status);return r.json();};
 const note=(requestId,data)=>call('append',{requestId,project:'component-check',kind:'note',data});
 const existing=await call('history',{project:'component-check'});
 if(existing.some(row=>row.data.marker==='started'))return;
 await note('start',{marker:'started'});
 const m={started:new Date().toISOString()};
 try{
   let t=Date.now();await Promise.all(Array.from({length:8},()=>note('concurrent',{sample:true})));m.concurrentMs=Date.now()-t;
   m.distinctConcurrentWrites=(await call('history',{project:'component-check'})).filter(x=>x.data.sample).length;
   const doc=await call('document',{requestId:'fixture',title:'Loan fixture',source:'Synthetic test',body:'The mortgage must be paid monthly.'});
   const rows=await call('missing',doc);t=Date.now();
   const [record,query]=await embeddings(env.AI,[rows[0].body,'repaying a home loan']);
   await call('index',{...doc,entries:[{fragment:rows[0].fragment,vector:record}]});
   m.semanticHit=(await call('search',{query:'repaying a home loan',vector:query}))[0]?.doc===doc.doc;m.embeddingAndReadMs=Date.now()-t;
   t=Date.now();await call('enqueue',{requestId:'job',project:'component-check'});
   for(let i=0;i<16;i++){const job=await call('job',{requestId:'job'});if(job.status==='complete'){m.reportRecords=job.result.entries.length;break;}await new Promise(r=>setTimeout(r,400));}
   m.reportMs=Date.now()-t;
 }catch(e){m.error=String(e.message).slice(0,300);}
 await note('receipt',{marker:'receipt',...m});
}};
