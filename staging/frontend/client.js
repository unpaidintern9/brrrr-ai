"use strict";
function worksheet(values){
  // Whole cents and basis points. Rounding the loan once avoids accumulating display error.
  const [price,repairs,other,arv,bps,fees]=values.map(n=>Math.round(Number(n)*100));
  const total=price+repairs+other;
  const loan=Math.round(arv*bps/10000);
  const net=loan-fees;
  const fmt=n=>(n/100).toLocaleString("en-US",{style:"currency",currency:"USD",minimumFractionDigits:n%100?2:0});
  const row=[["Cash invested",fmt(total)],["Gross loan",fmt(loan)],["Net proceeds",fmt(net)],
    [net>total?"Excess proceeds":"Cash left in deal",fmt(Math.abs(net-total))]];
  const description="Cash purchase, no debt payoff. Purchase "+fmt(price)+", rehab "+fmt(repairs)+", closing and holding "+fmt(other)+", estimated after-repair value "+fmt(arv)+", LTV "+(bps/100)+"%, refinance fees "+fmt(fees)+".";
  return {row,description};
}
const $=id=>document.getElementById(id), compose=$("compose"), form=$("worksheet"), chat=$("thread"), modal=$("modal");
let photo="", historyList=[], busy=false, resizing=false, resetId=0;
let conversationId=crypto.randomUUID();
function saveChat(){try{localStorage.setItem("brrrr-openclaw-chat-v1",JSON.stringify({id:conversationId,messages:historyList}));}catch{}}
function statusMessage(s=""){$("status").hidden=!s;$("status").textContent=s}
function controls(){
  $("send").disabled=busy||resizing||(!photo&&!compose.value.trim());
  for(const id of ["attachButton","remove","mode","numbers","calc","rehab","rent"])$(id).disabled=busy||resizing;
  compose.readOnly=busy;
}
function bottom(){$("scroll").scrollTop=$("scroll").scrollHeight}
function draft(s){
  compose.value=s;controls();compose.focus();
  compose.setSelectionRange(s.length,s.length);
}
$("rehab").onclick=()=>draft("Build a prioritized walkthrough checklist for a rental rehab. Separate inspection items from cosmetic work. Ask what you need to know about the property first.");
$("rent").onclick=()=>draft("Help me test the monthly cash flow on a rental. Ask for my rent, vacancy, reserves, operating expenses and debt payments. Flag missing expenses before calculating.");
$("calc").onclick=$("numbers").onclick=()=>{refreshSheet();modal.showModal()};
$("close").onclick=()=>modal.close();
$("sample").onclick=()=>{
  const values=[120000,30000,5000,220000,75,4000];
  form.querySelectorAll("input").forEach((el,i)=>{el.value=values[i]});refreshSheet();
};
function refreshSheet(){
  const summary=$("summary");summary.replaceChildren();
  if(!form.checkValidity()){summary.textContent="Enter all six figures to see the results. Use 0 for any costs that do not apply.";return}
  const result=worksheet([...new FormData(form).values()]);
  for(const pair of result.row) {
    const el=document.createElement("div");el.className="line";
    const amount=document.createElement("b");amount.textContent=pair[1];
    el.append(pair[0],amount);summary.append(el);
  }
  return result;
}
form.oninput=refreshSheet;
form.onsubmit=e=>{
  e.preventDefault();const res=refreshSheet();if(!res)return;
  const text=res.description+"\n"+res.row.map(row=>row.join("  ")).join("\n")+"\nExplain this refinance scenario and the assumptions to verify. Excess proceeds are borrowed funds.";
  const current=compose.value.trim();
  const next=current?current+"\n"+text:text;
  if(next.length>6000){$("summary").textContent="Shorten your existing message first.";return}
  modal.close();draft(next);
};
$("attachButton").onclick=()=>$("file").click();
function setPhoto(s){
  photo=s;$("attach").hidden=!s;
  if(s)$("thumb").src=s;else $("thumb").removeAttribute("src");
  $("file").value="";controls();
}
$("remove").onclick=()=>setPhoto("");
$("file").onchange=async e=>{
  const f=e.target.files[0];if(!f)return;
  const epoch=resetId;
  resizing=true;controls();statusMessage();
  const link=URL.createObjectURL(f);
  try {
    if(f.size>25000000||!f.type.startsWith("image/")||f.type.includes("svg"))throw Error();
    const img=new Image();img.src=link;await img.decode();
    if(epoch!==resetId)return;
    const canvas=document.createElement("canvas"),scale=Math.min(1,1280/Math.max(img.width,img.height));
    canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));
    const ctx=canvas.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    let s=canvas.toDataURL("image/jpeg",0.82);
    if(s.length>1450000)s=canvas.toDataURL("image/jpeg",0.55);
    if(s.length>1450000||!s.startsWith("data:image/jpeg"))throw Error();
    setPhoto(s);
  } catch{if(epoch===resetId){setPhoto("");statusMessage("Choose a JPEG or PNG photo under 25 MB.")}}
  finally{resizing=false;controls()}
};
$("new").onclick=()=>{
  if((historyList.length||busy||photo||compose.value.trim())&&!confirm("Clear the current chat and worksheet?"))return;
  resetId++;conversationId=crypto.randomUUID();try{localStorage.removeItem("brrrr-openclaw-chat-v1");}catch{}busy=false;chat.replaceChildren();historyList=[];form.reset();compose.value="";setPhoto("");statusMessage();chat.hidden=true;$("intro").hidden=false;$("mode").value="fast";controls();
};
function bubble(cls,body,pic){
  const el=document.createElement("article");el.className=cls;
  if(pic){const img=document.createElement("img");img.alt="Attached photo";img.src=pic;el.append(img)}
  el.append(body);chat.append(el);return el;
}
function showReply(el,content,elapsed){
  el.replaceChildren();
  const who=document.createElement("span");who.className="who";who.textContent="BRRRR AI";
  const stamp=document.createElement("span");stamp.className="stamp";stamp.textContent=elapsed==="saved"?"Saved":elapsed+"s";who.append(stamp);el.append(who);
  const safe=content.replace(/^#{1,6} +/gm,"").replace(/^\s*[*-] +/gm,"• ");
  safe.split(/(\*\*[^*\n]+\*\*)/g).forEach((part,i)=>{
    if(i%2){const b=document.createElement("strong");b.textContent=part.slice(2,-2);el.append(b)}
    else el.append(part);
  });
}
function recent(next){
  const list=historyList.slice(-12).concat(next);
  while(list.length>1&&list.reduce((total,x)=>total+x.content.length,0)>35000)list.splice(0,2);
  return list;
}
compose.oninput=controls;
compose.onkeydown=e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.isComposing&&matchMedia("(pointer:fine)").matches){e.preventDefault();$("composer").requestSubmit()}};
$("composer").onsubmit=async e=>{
  e.preventDefault();if($("send").disabled||busy)return;
  const epoch=resetId;busy=true;controls();statusMessage();
  const prompt=compose.value.trim()||"Review this photo. Summarize visible items, uncertainties, and what to check on site.";
  const next={role:"user",content:prompt}, picture=photo;
  const body=JSON.stringify({session:conversationId,messages:[next],mode:$("mode").value,photo:picture});
  $("intro").hidden=true;chat.hidden=false;
  const user=bubble("user",prompt,picture);
  const answer=bubble("assistant","Working… After a break, the assistant may take a minute to wake up.");
  compose.blur();compose.value="";setPhoto("");bottom();
  const start=performance.now();
  try {
    const response=await fetch("/chat",{method:"POST",headers:{"Content-Type":"application/json"},body,redirect:"manual"});
    if(epoch!==resetId)return;
    if(response.type==="opaqueredirect"||[401,403].includes(response.status)){statusMessage("Session expired. Copy anything you need, then reload to sign in.");throw Error()}
    const result=await response.json();
    if(epoch!==resetId)return;
    if(!response.ok||!result.answer){statusMessage(result.error||"No response. Please retry.");throw Error()}
    const text=result.answer+(result.truncated?"\n\n[Response limit reached. Ask me to continue.]":"");
    historyList=recent(next).concat({role:"assistant",content:text.slice(0,13500)});
    saveChat();showReply(answer,text,((performance.now()-start)/1000).toFixed(1));answer.scrollIntoView({block:"start"});
  } catch {
    if(epoch!==resetId)return;
    user.remove();answer.remove();compose.value=prompt;setPhoto(picture);
    if(!historyList.length){chat.hidden=true;$("intro").hidden=false}
    if($("status").hidden)statusMessage("Connection interrupted. Your message is ready to retry.");
  } finally {if(epoch===resetId){busy=false;controls()}}
};
controls();

try{
 const saved=JSON.parse(localStorage.getItem("brrrr-openclaw-chat-v1")||"null");
 if(saved&&/^[a-zA-Z0-9-]{1,80}$/.test(saved.id)&&Array.isArray(saved.messages)&&saved.messages.length<=14&&saved.messages.every((m,i)=>m.role===(i%2?"assistant":"user")&&typeof m.content==="string"&&m.content.length<=14000)){
  conversationId=saved.id;historyList=saved.messages;
  if(historyList.length){$("intro").hidden=true;chat.hidden=false;for(const m of historyList){const el=bubble(m.role,m.role==="user"?m.content:"");if(m.role==="assistant")showReply(el,m.content,"saved");}}
 }
}catch{}
