import {ApiError} from './store.mjs';
import {label} from './field.mjs';
const str={type:'string'},num={type:'number'};
const obj=(properties,required=Object.keys(properties))=>({type:'object',properties,required,additionalProperties:false});
const array=items=>({type:'array',items});
const financial=obj(Object.fromEntries('purchasePrice rehabCost closingHoldingCost arv ltvPct refinanceFees annualInterestPct termYears monthlyRent vacancyPct monthlyOperatingExpenses monthlyReserves'.split(' ').map(k=>[k,num])));
const scope={project:str,requestId:str};
function tool(name,path,description,properties,required=Object.keys(properties)){
 return {name,path,description,inputSchema:obj(properties,required)};
}
const calculation=(name,description,input)=>tool(name,'tools/'+name,description,{input,...scope},['input']);
export const catalog=[
 calculation('deal','Analyze a cash purchase, rehab, rental cash flow, DSCR and refinance. All monetary inputs are USD. Percentages are whole percentages.',financial),
 calculation('rehab','Calculate rehab quantities and material pack costs.',obj({lines:array(obj({task:str,material:str,unit:str,quantity:num,wastePct:num,packSize:num,packPrice:num}))})),
 calculation('quotes','Compare contractor bids against required scope and flag omissions.',obj({scope:array(str),bids:array(obj({contractor:str,lines:array(obj({item:str,amount:num}))}))})),
 calculation('invoice','Reconcile receipt lines and tax against the stated total.',obj({lines:array(obj({quantity:num,unitPrice:num})),tax:num,statedTotal:num})),
 calculation('visits','Order property visits using a supplied travel time matrix.',obj({stops:array(str),minutes:array(array(num)),source:str})),
 tool('research','research','Fetch one official source. hud takes zip, census takes address, fema takes lat and lon, zoning and permits take NYC bbl. federalregister searches notices and library searches historical maps by query; websearch takes query; page extracts a named Wikipedia title.',{provider:{enum:['hud','census','fema','zoning','permits','websearch','page','library','federalregister']},title:str,query:str,zip:str,address:str,lat:num,lon:num,bbl:str,...scope},['provider']),
 tool('lead','leads','Save an observed lead with its source.',{text:str,source:str,...scope}),
 tool('history','history','Read a project history.',{project:str}),
 tool('portfolio','portfolio','List the signed member’s projects.',{}),
 tool('report','reports','Queue a report of the selected project.',scope),
 tool('report_status','reports/status','Read queued report status and completed output.',{requestId:str}),
 tool('discovery','discovery','Search available general web indexes and return source links.',{query:str}),
 tool('private_files','files/list','List the current workspace’s stored originals.',{}),
 tool('knowledge_context','knowledge/context','Read the cited passage and its neighbors in the authorized scope.',{scope:{enum:['private','academy']},doc:str,fragment:{type:'integer',minimum:1}}),
 tool('knowledge','search','Search private and approved Academy passages with citations.',{query:str})
];
const byName=new Map(catalog.map(t=>[t.name,t]));
export async function mcp(message,run){
 const response=(result)=>Response.json({jsonrpc:'2.0',id:message.id,result},{headers:{'Cache-Control':'no-store'}});
 const error=(code,messageText)=>Response.json({jsonrpc:'2.0',id:message.id??null,error:{code,message:messageText}},{headers:{'Cache-Control':'no-store'}});
 if(message.jsonrpc!=='2.0')return error(-32600,'JSON-RPC 2.0 required.');
 if(message.method==='notifications/initialized'&&message.id===undefined)return new Response(null,{status:202});
 if(message.method==='initialize')return response({protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'brrrr-academy',version:'2.0.0'}});
 if(message.method==='ping')return response({});
 if(message.method==='tools/list')return response({tools:catalog.map(({path,...entry})=>entry)});
 if(message.method!=='tools/call')return error(-32601,'Unknown method.');
 const entry=byName.get(message.params?.name);
 if(!entry)return error(-32602,'Unknown tool.');
 const r=await run(entry.path,message.params.arguments??{}).catch(e=>Response.json({error:e.message},{status:400}));
 return response({content:[{type:'text',text:JSON.stringify(await r.json())}],isError:!r.ok});
}
function simplePlan(prompt){
 const steps=[];
 const zip=prompt.match(/\b\d{5}\b/)?.[0],bbl=prompt.match(/\b[1-5]\d{9}\b/)?.[0];
 if(zip&&/\b(hud|rent benchmark|fair market rent)\b/i.test(prompt))steps.push({tool:'research',args:{provider:'hud',zip}});
 for(const provider of ['zoning','permits'])if(bbl&&prompt.toLowerCase().includes(provider.slice(0,-1)))steps.push({tool:'research',args:{provider,bbl}});
 if(/^(list|show|view) (my )?(portfolio|projects)[.!?]?$/i.test(prompt))steps.push({tool:'portfolio',args:{}});
 if(/\b(generate|prepare|create|build) (a |the |my )?(project )?report\b/i.test(prompt))steps.push({tool:'report',args:{}});
 // Route only when every clause was recognized; preserve mixed requests for the planner.
 const clauses=prompt.split(/\band\b|\bthen\b|[;]/i).filter(x=>x.trim());
 return steps.length&&steps.length===clauses.length?steps:null;
}
export async function assistant(body,ai,run,journal,onProgress=()=>{}){
 const began=Date.now();let firstUsefulMs=null;
 const prompt=label(body.prompt,3600),project=label(body.project,80),requestId=label(body.requestId,60);
 const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([project,prompt])));
 const fingerprint=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
 const prior=journal?await journal('workflow',{requestId,fingerprint}):null;
 let plan=prior?.plan??simplePlan(prompt),usage=null;onProgress({phase:plan?'routing':'planning'});
 if(!plan){
   if(!ai)throw new ApiError(503,'Model unavailable.');
   const instructions=`Choose up to four actions in order. Reply only with {"steps":[{"tool":"name","args":{}}]} or {"question":"required missing fact?"}. Project and workflow IDs are already selected. Never ask for them. Use only explicit user facts. For bids for a named trade, that trade is the required scope item. Save calculated work automatically before reporting.
Available arguments:
portfolio, history, report, private_files: {}
research: {provider:hud,zip} or {provider:census,address} or {provider:fema,lat,lon} or {provider:zoning|permits,bbl} or {provider:websearch|library|federalregister,query} or {provider:page,title}
knowledge, discovery: {query}
knowledge_context: {scope:private|academy,doc,fragment} for a supplied citation
lead: {text:exact observed text}
quotes: {input:{scope:[item],bids:[{contractor,lines:[{item,amount}]}]}}
invoice: {input:{lines:[{quantity,unitPrice}],tax,statedTotal}}
rehab: {input:{lines:[{task,material,unit,quantity,wastePct,packSize,packPrice}]}}
deal: {input:{purchasePrice,rehabCost,closingHoldingCost,arv,ltvPct,refinanceFees,annualInterestPct,termYears,monthlyRent,vacancyPct,monthlyOperatingExpenses,monthlyReserves}}
visits: {input:{stops:[name],minutes:[[number]],source}}
Use JSON strings for text and numbers for amounts. Separate each source lookup. Do not invent missing financial values.`;
   const result=await ai.run('@cf/qwen/qwen3.8-27b',{messages:[{role:'system',content:instructions},{role:'user',content:prompt}],temperature:0,max_completion_tokens:850,chat_template_kwargs:{enable_thinking:false}});
   usage=result.usage??null;
   const raw=result.response??result.choices?.[0]?.message?.content;
   let parsed;try{parsed=JSON.parse(raw.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi,''));}catch{throw new ApiError(422,'Please specify the action and required inputs.');}
   if(parsed.question)return {question:label(parsed.question,600),results:[]};
   plan=parsed.steps;
 }
 if(!Array.isArray(plan)||!plan.length||plan.length>4)throw new ApiError(422,'Unsupported workflow.');
 const numeric=new Set((prompt.replaceAll(',','').match(/-?\d+(?:\.\d+)?/g)??[]).map(Number));
 function validate(v){if(typeof v==='number'&&!numeric.has(v))throw new ApiError(422,'Supply all numeric inputs explicitly.');if(v&&typeof v==='object')Object.values(v).forEach(validate);}
 const saved=journal?await journal('workflow',{requestId,fingerprint,plan}):null;
 plan=saved?.plan??plan;
 const steps=plan.map(({tool,args},i)=>{
   const entry=byName.get(tool);
   if(!entry||!args||Array.isArray(args)||typeof args!=='object')throw new ApiError(422,'Invalid tool selection.');
   validate(args);const scoped={...args};
   if(tool==='lead'){
     if(typeof args.text!=='string'||!prompt.includes(args.text))throw new ApiError(422,'Provide the exact lead observation.');
     scoped.source='Member request';
   }
   if(tool==='research')for(const k of ['zip','address','bbl'])if(args[k]&&!prompt.includes(args[k]))throw new ApiError(422,'Supply the property identifier explicitly.');
   if('project' in entry.inputSchema.properties)scoped.project=project;
   if('requestId' in entry.inputSchema.properties&&tool!=='report_status')scoped.requestId=requestId+'-'+i;
   return {entry,scoped};
 });
 const results=saved?.results??[];
 onProgress({phase:'plan_ready',tools:steps.map(step=>step.entry.name),completed:results.length,total:steps.length});
 for(let i=results.length;i<steps.length;i++){
   const {entry,scoped}=steps[i];onProgress({phase:'running',tool:entry.name,step:i+1,total:steps.length});
   const start=Date.now();let r;
   try{r=await run(entry.path,scoped);}catch(error){r=Response.json({error:error.message},{status:error.status??400});}
   const result={tool:entry.name,status:r.status,ms:Date.now()-start,output:await r.json()};
   results.push(r.ok&&journal?await journal('checkpoint',{requestId,step:i,result}):result);
   if(r.ok){firstUsefulMs??=Date.now()-began;onProgress({phase:'tool_complete',tool:entry.name,step:i+1,total:steps.length,output:result.output});}
   if(!r.ok)break;
 }
 return {project,results,usage,timing:{firstUsefulMs:firstUsefulMs??(results.length?Date.now()-began:null),totalMs:Date.now()-began}};
}

export function streamWorkflow(start){
 const encoder=new TextEncoder();let closed=false;
 return new Response(new ReadableStream({
   async start(controller){
     const send=(event,data)=>{if(!closed)controller.enqueue(encoder.encode('event: '+event+'\ndata: '+JSON.stringify(data)+'\n\n'));};
     try{send('progress',{phase:'accepted'});const result=await start(data=>send('progress',data));send('result',result);}
     catch(error){send('error',{error:error.status||error.name==='ToolInputError'?error.message:'Workflow interrupted.'});}
     finally{if(!closed)controller.close();}
   },cancel(){closed=true;}
 }),{headers:{'Content-Type':'text/event-stream','Cache-Control':'private, no-store'}});
}
