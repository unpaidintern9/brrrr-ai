import app from './worker.mjs';
const checkPage=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Owner staging verification</title><h1>Owner staging verification</h1><p>Runs a synthetic roster search, a refinance calculation, two chat turns and an image check using the signed-in workspace. Leave this tab open to check recall again after the container sleeps.</p><button id="run">Run checks</button> <button id="recall">Check recall</button><pre id="results" aria-live="polite"></pre><script nonce="__NONCE__">
const output=document.querySelector('#results');const id=crypto.randomUUID();const marker='BIRCH-'+id.slice(0,8);
async function check(name,path,body,verify){const start=performance.now();try{const res=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await res.json();output.textContent+=name+' '+(res.ok&&verify(data)?'PASS':'FAIL')+' '+res.status+' '+Math.round(performance.now()-start)+' ms\\n';}catch{output.textContent+=name+' interrupted\\n';}}
const chat=(text,photo)=>({session:id,mode:'fast',messages:[{role:'user',content:text}],...(photo?{photo}:{})});
const recall=()=>check('Conversation recall','/chat',chat('Reply only with the exact test marker I asked you to remember.'),x=>x.answer?.includes(marker));
document.querySelector('#run').onclick=async e=>{e.target.disabled=true;await check('Private R2 lookup','/tools/member',{name:'Synthetic Zzfixture '+id.slice(0,8)},x=>x.result?.match_type==='not_found_in_saved_list'&&x.result?.source?.entry_count>0);
await check('Refinance calculation','/tools/deal',{purchasePrice:120000,rehabCost:30000,closingHoldingCost:5000,arv:220000,ltvPct:75,refinanceFees:4000,annualInterestPct:6,termYears:30,monthlyRent:2200,vacancyPct:5,monthlyOperatingExpenses:500,monthlyReserves:150},x=>x.result?.monthlyCashFlowAfterReserves===450.74&&x.result?.dscr===1.6073);
await check('First chat','/chat',chat('Remember the test marker '+marker+' in this conversation. Repeat it exactly.'),x=>x.answer?.includes(marker));
await recall();const canvas=document.createElement('canvas');canvas.width=160;canvas.height=120;const c=canvas.getContext('2d');c.fillStyle='blue';c.fillRect(0,0,160,120);await check('Photo analysis','/chat',chat('Which single color fills this test image?',canvas.toDataURL('image/jpeg')),x=>/blue/i.test(x.answer));
};document.querySelector('#recall').onclick=recall;</script></html>`;
export default {async fetch(req,env,ctx){
 const url=new URL(req.url);
 if(url.pathname==='/project-tools'&&req.method==='POST'){
  const gate=await app.fetch(new Request(new URL('/',url),{headers:req.headers}),env,ctx);
  if(gate.status!==200)return gate;
  if(req.headers.get('Origin')!==url.origin||req.headers.get('Content-Type')?.split(';')[0]!=='application/json')return new Response(null,{status:403});
  if(!env.OWNER_TOOLS)return new Response(null,{status:503});
  return env.OWNER_TOOLS.fetch(new Request('https://owner-projects.internal/mcp',{method:'POST',headers:{'Content-Type':'application/json'},body:req.body}));
 }
 if(url.pathname==='/verify'&&req.method==='GET'){
  const gate=await app.fetch(new Request(new URL('/',url),req),env,ctx);
  if(gate.status!==200)return gate;
  const nonce=crypto.randomUUID().replaceAll('-','');
  return new Response(checkPage.replace('__NONCE__',nonce),{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"}});
 }
 const started=Date.now(),result=await app.fetch(req,env,ctx);
 if(['/chat','/tools/member','/tools/deal'].includes(url.pathname))console.log(JSON.stringify({operation:url.pathname,status:result.status,ms:Date.now()-started}));
 return result;
}};
