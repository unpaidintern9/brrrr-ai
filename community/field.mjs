import { ToolInputError, analyzeCashPurchase } from '../staging/frontend/fast-tools.mjs';
export function label(value,max=160) {
  if(typeof value!=='string'||!value.trim()||value.length>max) throw new ToolInputError('A required text field is missing or too long.');
  return value.trim();
}
export function number(value,max,min=0) {
  if(!Number.isFinite(value)||value<min||value>max)throw new ToolInputError('A numeric input is missing or out of range.');
  return value;
}
function items(list,max=60) {
  if(!Array.isArray(list)||!list.length||list.length>max)throw new ToolInputError('Invalid item count.');
  return list;
}
const cents = n=>Math.round(number(n,1e8)*100);
export function rehab({lines}) {
  const materials=items(lines).map(row=>{
    const quantity=number(row.quantity,1e5),waste=number(row.wastePct,100),pack=number(row.packSize,1e5,0.001);
    const packs=Math.ceil(Number((quantity*(1+waste/100)/pack).toFixed(9)));
    const cost=packs*cents(row.packPrice);
    if(!Number.isSafeInteger(cost)||cost>1e12)throw new ToolInputError('Line total exceeds supported range.');
    return {task:label(row.task),material:label(row.material),unit:label(row.unit,24),packs,packSize:pack,cost:cost/100};
  });
  return {materials,total:materials.reduce((sum,m)=>sum+Math.round(m.cost*100),0)/100,currency:'USD',basis:'User-supplied quantities and pack prices. Labor and taxes excluded.'};
}
export function quotes({scope,bids}) {
  const required=items(scope).map(x=>label(x));if(new Set(required).size!==required.length)throw new ToolInputError('Use unique scope items.');
  return items(bids,10).map(b=>{
    const lines=items(b.lines).map(l=>({item:label(l.item),amount:cents(l.amount)}));
    const quoted=new Set(lines.map(l=>l.item));
    if(quoted.size!==lines.length)throw new ToolInputError('Duplicate bid item.');
    return {contractor:label(b.contractor),total:lines.reduce((s,l)=>s+l.amount,0)/100,missing:required.filter(x=>!quoted.has(x)),extra:lines.filter(x=>!required.includes(x.item)).map(x=>x.item),currency:'USD'};
  });
}
export function invoice({lines,tax,statedTotal}) {
  const subtotal=items(lines).reduce((s,l)=>s+Math.round(number(l.quantity,1e5)*cents(l.unitPrice)),0);
  if(!Number.isSafeInteger(subtotal))throw new ToolInputError('Invoice too large.');
  const computed=subtotal+cents(tax);
  return {subtotal:subtotal/100,computedTotal:computed/100,difference:(cents(statedTotal)-computed)/100,currency:'USD',basis:'User-confirmed line items. Verify OCR against the original.'};
}
// Shortest open visit sequence from stop 0, using supplied directional travel times.
export function visits({stops,minutes,source}) {
  const names=items(stops,11).map(x=>label(x)),n=names.length;
  if(!Array.isArray(minutes)||minutes.length!==n||minutes.some(r=>!Array.isArray(r)||r.length!==n))throw new ToolInputError('Supply a square travel-time matrix.');
  minutes.forEach(row=>row.forEach(v=>number(v,1440)));
  const paths=new Map([['1,0',{time:0,order:[0]}]]);
  for(let mask=1;mask<1<<n;mask+=2)for(let last=0;last<n;last++){
    const current=paths.get([mask,last].join(','));if(!current)continue;
    for(let next=1;next<n;next++)if(!(mask&(1<<next))){
      const key=[mask|(1<<next),next].join(','),time=current.time+minutes[last][next];
      if(!paths.has(key)||time<paths.get(key).time)paths.set(key,{time,order:[...current.order,next]});
    }
  }
  const best=Array.from({length:n},(_,i)=>paths.get([(1<<n)-1,i].join(','))).filter(Boolean).sort((a,b)=>a.time-b.time)[0];
  return {stops:best.order.map(i=>names[i]),minutes:best.time,source:label(source),limitation:'Supplied travel times. Excludes visits, time windows and return to start.'};
}
export const fieldTools=new Map([['deal',analyzeCashPurchase],['rehab',rehab],['quotes',quotes],['invoice',invoice],['visits',visits]]);
