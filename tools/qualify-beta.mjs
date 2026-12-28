// Each participant runs this in their own normal Cloudflare Access session.
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';

const [phase,host,provided]=process.argv.slice(2);
const key=provided||(phase==='first'?randomUUID():'');
if(!['first','second','verify'].includes(phase)||!/^https:\/\/[a-z0-9.-]+\.workers\.dev$/.test(host)||!/^[a-f0-9-]{36}$/.test(key))throw Error('Usage: node qualify-beta.mjs first|second|verify https://<approved-beta>.workers.dev [test-UUID]');
const project='Isolation QA '+key;
function post(path,body){
 const run=spawnSync('cloudflared',['access','curl',host+path,'--silent','--show-error','--max-time','25','--header','Content-Type: application/json','--header','Origin: '+host,'--data-binary','@-','--write-out','\n%{http_code}'],{input:JSON.stringify(body),encoding:'utf8',timeout:30000});
 if(run.status!==0)throw Error('Sign in to the approved beta and retry.');
 const split=run.stdout.lastIndexOf('\n'),status=Number(run.stdout.slice(split+1));
 if(status<200||status>=300)throw Error('Beta returned HTTP '+status);
 return JSON.parse(run.stdout.slice(0,split));
}
function observations(){return post('/history',{project}).map(row=>row.data.text);}
const mine=phase==='second'?'Second participant QA':'First participant QA';
if(phase!=='verify'){
 const prior=observations();
 assert.ok(prior.length===0||(prior.length===1&&prior[0]===mine),'Cross-account visibility or reused challenge');
 post('/leads',{project,requestId:key,text:mine,source:'Synthetic isolation check'});
}
assert.deepEqual(observations(),[mine]);
console.log(JSON.stringify({phase,key,verified:true}));
