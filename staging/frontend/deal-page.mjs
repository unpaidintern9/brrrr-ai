const fields=[
  ['purchasePrice','Purchase price ($)'],['rehabCost','Rehab cost ($)'],['closingHoldingCost','Closing and holding costs ($)'],
  ['arv','Assumed after-repair value ($)'],['ltvPct','Loan to value (%)'],['refinanceFees','Refinance fees ($)'],
  ['annualInterestPct','Annual fixed rate (%)'],['termYears','Term (years)'],['monthlyRent','Monthly rent ($)'],
  ['vacancyPct','Vacancy (%)'],['monthlyOperatingExpenses','Monthly operating expenses ($)'],['monthlyReserves','Monthly reserves ($)']
];
export default `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BRRRR refinance worksheet</title>
<style nonce="__NONCE__">body{font:1rem/1.5 system-ui;max-width:48rem;margin:auto;padding:2rem;color:#192a28}form{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:1rem}input,button{display:block;padding:.6rem;font:inherit;box-sizing:border-box;width:100%}dt{margin-top:.7rem}dd{margin:0;font-weight:bold}</style>
<a href="/">Back to workspace</a><h1>Cash purchase and refinance</h1><p>Enter your assumptions. Include taxes and insurance in operating expenses, and enter reserves separately.</p>
<form>${fields.map(([key,title])=>'<label>'+title+'<input required type="number" min="0" step="any" name="'+key+'"></label>').join('')}<button>Analyze deal</button></form>
<section aria-live="polite" id="result"></section>
<script nonce="__NONCE__">document.querySelector('form').onsubmit=async e=>{
 e.preventDefault();const form=e.target,output=document.querySelector('#result');output.textContent='Calculating…';
 try{const payload=Object.fromEntries(Array.from(new FormData(form),([k,v])=>[k,Number(v)]));
 const response=await fetch('/tools/deal',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 const data=await response.json();if(!response.ok)throw Error(data.error);
 const list=document.createElement('dl');for(const [key,value] of Object.entries(data.result)){
 if(['scenario','currency','assumptions'].includes(key))continue;
 const term=document.createElement('dt'),amount=document.createElement('dd');term.textContent=key.replace(/([A-Z])/g,' $1');
 amount.textContent=value===null?'Not applicable':key==='dscr'?value+'×':key==='cashOnCashPct'?value+'%':new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(value);list.append(term,amount);}
 output.replaceChildren(list);for(const note of data.result.assumptions){const p=document.createElement('p');p.textContent=note;output.append(p);}
 }catch(error){output.textContent=error.message||'Reload and try again.';}
}</script></html>`;
