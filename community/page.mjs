export function dashboard(){
 const nonce=crypto.randomUUID().replaceAll('-','');
 const page=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Academy project workspace</title>
 <style nonce="${nonce}">body{font:16px/1.5 system-ui;background:#f5f4ef;color:#192a24;max-width:58rem;margin:auto;padding:1.5rem}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(16rem,1fr));gap:1rem}section{background:white;padding:1.25rem;border:1px solid #ccc;border-radius:.4rem}h1,h2{font-family:Georgia,serif}h2{margin:0 0 1rem}label{display:block}input,textarea,button{box-sizing:border-box;width:100%;font:inherit;padding:.6rem;margin:.2rem 0 .6rem}button{background:#244c3c;color:white;border:0;cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
 <header><h1>Academy project workspace</h1></header><main>
 <section><h2>Project assistant</h2><form data-path="assistant"><label>Project<input name="project" required maxlength="80"></label><label>Request<textarea name="prompt" required placeholder="Find the HUD rent benchmark for ZIP 10001 and prepare a project report"></textarea></label><button>Run workflow</button></form></section>
 <section><h2>Deal analyzer</h2><details><summary>Cash purchase and refinance</summary><form data-path="tools/deal"><label>Save to project<input name="project" required></label>${Object.entries({purchasePrice:'Purchase ($)',rehabCost:'Rehab ($)',closingHoldingCost:'Closing and holding ($)',arv:'Assumed ARV ($)',ltvPct:'Refinance LTV (%)',refinanceFees:'Refinance fees ($)',annualInterestPct:'Annual rate (%)',termYears:'Term (years)',monthlyRent:'Monthly rent ($)',vacancyPct:'Vacancy (%)',monthlyOperatingExpenses:'Monthly operating expenses ($)',monthlyReserves:'Monthly reserves ($)'}).map(([key,title])=>'<label>'+title+'<input required type="number" min="0" step="any" name="'+key+'"></label>').join('')}<button>Analyze and save</button></form></details></section>
 <section><h2>Rehab planner</h2><details><summary>Plan material quantities</summary><form data-path="tools/rehab"><label>Project<input name="project" required></label>${['task','material','unit','quantity','wastePct','packSize','packPrice'].map((key,i)=>'<label>'+['Task','Material','Unit','Quantity','Waste (%)','Quantity per pack','Price per pack ($)'][i]+'<input required name="'+key+'" '+(i>=3?'type="number" min="0" step="any"':'')+'></label>').join('')}<button>Calculate and save</button></form></details></section>
 <section><h2>Document center</h2><form data-path="files"><label>Private original (up to 512 KiB)<input type="file" name="file" accept="image/jpeg,image/png,application/pdf" required></label><button>Store file</button></form><form data-path="files/list"><button>Browse private files</button></form></section>
 <section><h2>Property visit</h2><form data-path="leads"><label>Project<input name="project" required maxlength="80"></label><label>Observation<textarea name="text" required></textarea></label><label>Source<input name="source" placeholder="Site visit or document reference" required></label><button>Save lead</button></form></section>
 <section><h2>Knowledge library</h2><form data-path="search"><label>Search Academy and private documents<input name="query" required></label><button>Find passages</button></form><form data-path="documents"><label>Document title<input name="title" required></label><label>Source reference<input name="source" required></label><label>Authorized text<textarea name="body" required></textarea></label><button>Save privately</button></form></section>
 <section><h2>Rental research</h2><form data-path="research"><label>ZIP code<input name="zip" required pattern="[0-9]{5}" inputmode="numeric"></label><button>Look up HUD benchmark</button></form></section>
 <section><h2>Portfolio</h2><form data-path="portfolio"><button>List projects</button></form><form data-path="history"><label>Project history<input name="project" required></label><button>View activity</button></form><form data-path="reports"><label>Project<input name="project" required></label><button>Generate report</button></form></section></main>
 <pre aria-live="polite" id="output"></pre><script nonce="${nonce}">
 const output=document.querySelector('#output');
 async function call(path,body){const r=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await r.json();if(!r.ok)throw Error(data.error);return data;}
 async function workflow(body){
  const response=await fetch('/assistant/stream',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok)throw Error('Sign in or retry later.');
  const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();let buffer='';
  for(;;){const {done,value}=await reader.read();if(done)throw Error('Workflow interrupted. Retry to resume.');buffer+=value;
   let end;while((end=buffer.indexOf('\\n\\n'))>=0){const record=buffer.slice(0,end);buffer=buffer.slice(end+2);
    const [event,data]=record.split('\\n');const value=JSON.parse(data.slice(6));if(event==='event: result')return value;if(event==='event: error')throw Error(value.error);
    output.textContent=value.phase==='plan_ready'?'Workflow: '+value.tools.join(' → ')+' · '+value.completed+' of '+value.total+' saved':value.phase==='tool_complete'?JSON.stringify(value.output,null,2):value.tool?'Running '+value.tool+' ('+value.step+'/'+value.total+')':value.phase;}
  }
 }
 for(const form of document.forms){form.onsubmit=async e=>{e.preventDefault();const button=form.querySelector('button');button.disabled=true;
 const payload=Object.fromEntries(new FormData(form)),path=form.dataset.path;
 payload.requestId=form.dataset.pendingId||crypto.randomUUID();form.dataset.pendingId=payload.requestId;
 if(path==='research')payload.provider='hud';try{output.textContent='Working…';let result;
 if(path==='files'){const r=await fetch('/files',{method:'POST',headers:{'Content-Type':payload.file.type,'X-File-Name':encodeURIComponent(payload.file.name)},body:payload.file});result=await r.json();if(!r.ok)throw Error(result.error);const a=document.createElement('a');a.href='/files/'+result.id;a.textContent='Download private original';output.replaceChildren(a);return;}
 if(path==='files/list'){
  output.replaceChildren();const list=document.createElement('ul');output.append(list);
  const more=document.createElement('button');more.textContent='Load more files';
  const show=async before=>{more.disabled=true;const page=await call(path,{before});for(const file of page.files){
    const entry=document.createElement('li'),link=document.createElement('a');
    link.href='/files/'+file.id;link.download=file.name||'document';link.textContent=file.name||file.mime;
    entry.append(link,' · '+Math.ceil(file.size/1024)+' KiB · '+file.created.slice(0,10));list.append(entry);
   }if(!list.children.length)output.textContent='No private files saved.';
   more.remove();if(page.next){output.append(more);more.disabled=false;more.onclick=()=>show(page.next).catch(error=>{more.textContent=error.message;more.disabled=false;});}};
  await show();return;
 }
 if(path.startsWith('tools/')){const input={};for(const f of form.elements){if(f.name&&f.name!=='project')input[f.name]=f.type==='number'?Number(f.value):f.value;}result=await call(path,{project:payload.project,requestId:payload.requestId,input:path==='tools/rehab'?{lines:[input]}:input});}
 else if(path==='assistant')result=await workflow(payload);else result=await call(path,payload);
 if(path==='reports'){while(['queued','assembling'].includes(result.status)){output.textContent=result.status;await new Promise(r=>setTimeout(r,1600));result=await call('reports/status',{requestId:payload.requestId});}}
 output.textContent=JSON.stringify(result,null,2);delete form.dataset.pendingId;
 }catch(error){output.textContent=error.message;}finally{button.disabled=false;}};form.oninput=()=>delete form.dataset.pendingId;}
 </script></html>`;
 return new Response(page,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'nonce-"+nonce+"'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'"}});
}
