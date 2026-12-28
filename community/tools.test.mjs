import test from 'node:test';
import assert from 'node:assert/strict';
import {assistant,mcp} from './tools.mjs';
import {fusion} from './semantic.mjs';
const request={prompt:'Find the HUD rent benchmark for ZIP 10001 and prepare a report',project:'Oak',requestId:'sample'};
test('two-step workflow uses selected project and stable operation IDs',async()=>{
 const calls=[];await assistant(request,null,async(path,body)=>{calls.push({path,body});return Response.json({ok:true});});
 assert.deepEqual(calls.map(x=>[x.path,x.body.project,x.body.requestId]),[['research','Oak','sample-0'],['reports','Oak','sample-1']]);
});
test('planner cannot invent a price or route across workspaces',async()=>{
 const ai={run:async()=>({response:JSON.stringify({steps:[{tool:'deal',args:{input:{arv:999}}}]})})};
 await assert.rejects(assistant({...request,prompt:'Calculate my deal'},ai,()=>assert.fail()),/numeric inputs/);
});
test('MCP enumerates safe tools and rejects unknown tools',async()=>{
 const rpc=(method,params)=>mcp({jsonrpc:'2.0',id:1,method,params},()=>assert.fail());
 assert.ok((await(await rpc('tools/list')).json()).result.tools.some(t=>t.name==='quotes'));
 assert.equal((await(await rpc('tools/call',{name:'academy/publish'})).json()).error.code,-32602);
});
test('rank fusion retains semantic-only hits and original citation',()=>{
 const a={doc:'a',fragment:1,source:'one'},b={doc:'b',fragment:1,source:'two'};
 assert.deepEqual(fusion([a],[b,a]),[a,b]);
});
