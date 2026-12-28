// Run on an individual operator's machine. cloudflared manages the normal Access login.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
const endpoint='https://brrrr-community-stage.gilmer-research-dev.workers.dev/mcp';
async function forward(request){
 const child=spawn('cloudflared',['access','curl',endpoint,'--silent','--show-error','--max-time','90','--request','POST','--header','Content-Type: application/json','--header','Accept: application/json, text/event-stream','--data-binary','@-'],{stdio:['pipe','pipe','ignore']});
 child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(request));
 const completion=new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',resolve);});
 let bytes=0;const chunks=[];
 for await(const chunk of child.stdout){bytes+=chunk.length;if(bytes>1500000){child.kill();break;}chunks.push(chunk);}
 if(await completion!==0||bytes>1500000)throw Error('Access request failed.');
 if(request.id===undefined)return;
 const reply=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(reply.jsonrpc!=='2.0'||reply.id!==request.id)throw Error('Invalid server reply.');
 return reply;
}
for await(const line of createInterface({input:process.stdin})){
 let req;try{
   if(Buffer.byteLength(line)>16384)throw Error();
   req=JSON.parse(line);const result=await forward(req);
   if(result)console.log(JSON.stringify(result));
 }catch{if(req?.id!==undefined)console.log(JSON.stringify({jsonrpc:'2.0',id:req.id,error:{code:-32000,message:'Sign in to the BRRRR beta with cloudflared access login and retry.'}}));}
}
