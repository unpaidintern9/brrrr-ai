import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import app from "./worker.mjs";
import page from "./page.mjs";
const source=readFileSync("client.js","utf8");
const calc=vm.runInNewContext(source.split("const $=")[0]+";worksheet");
const input=[120000,30000,5000,220000,75,4000];
test("surplus, loan and fees",()=>{
 assert.deepEqual(Array.from(calc(input).row,x=>x[1]),["$155,000","$165,000","$161,000","$6,000"]);
 assert.equal(calc(input).row[3][0],"Excess proceeds");
});
test("shortfall, break-even and cents",()=>{
 assert.equal(calc([120000,30000,5000,200000,75,4000]).row[3].join(" "),"Cash left in deal $9,000");
 assert.equal(calc([120000,30000,0,200000,75,0]).row[3][1],"$0");
 assert.equal(calc([100,0,0,100.01,50,0]).row[1][1],"$50.01");
});
test("assembled page includes every control and valid script",()=>{
 const ids=new Set(Array.from(page.matchAll(/ id="([^"]+)"/g),m=>m[1]));
 for(const m of source.matchAll(/\$\("([^"]+)"\)/g))assert.ok(ids.has(m[1]),m[1]);
 new vm.Script(page.split('<script nonce="__NONCE__">')[1].split("</script>")[0]);
 assert.ok(page.includes(source));
});
const host="unit.example", origin="https://"+host, issuer="https://unit.cloudflareaccess.com";
const pair=await crypto.subtle.generateKey({name:"RSASSA-PKCS1-v1_5",modulusLength:2048,publicExponent:Uint8Array.of(1,0,1),hash:"SHA-256"},true,["sign","verify"]);
const pub=await crypto.subtle.exportKey("jwk",pair.publicKey);
globalThis.fetch=async url=>{assert.equal(url,issuer+"/cdn-cgi/access/certs");return Response.json({keys:[{...pub,kid:"localtest"}]})};
let calls=0, last;
const env={HOST:host,AUD:"app-test",OWNER:"owner@example.org",ISSUER:issuer,OPENCLAW:{fetch:async(url,options)=>{calls++;last={url,data:JSON.parse(options.body)};return Response.json({choices:[{message:{content:" Sample answer ",reasoning:"private"}}]})}}};
async function token(diff={}){
 const enc=obj=>Buffer.from(JSON.stringify(obj)).toString("base64url");
 const header=enc({alg:"RS256",kid:"localtest"})+"."+enc({aud:[env.AUD],iss:issuer,exp:Date.now()/1000+300,email:env.OWNER,...diff});
 const signature=await crypto.subtle.sign("RSASSA-PKCS1-v1_5",pair.privateKey,Buffer.from(header));
 return header+"."+Buffer.from(signature).toString("base64url");
}
const good=await token(), data={messages:[{role:"user",content:"Test a purchase"}]};
function run(jwt,body,from=origin){
 const headers={"Cf-Access-Jwt-Assertion":jwt,"Content-Type":"application/json",Origin:from};
 return app.fetch(new Request(origin+(body?"/chat":"/"),{method:body?"POST":"GET",headers,body:JSON.stringify(body)}),env);
}
test("deny absent, expired, wrong audience, wrong owner and wrong issuer", async()=>{
 for(const val of ["",await token({exp:1}),await token({aud:["other"]}),await token({email:"other@example.org"}),await token({iss:"https://other.example"})]){
   assert.equal((await run(val,data)).status,403);
 }
 assert.equal(calls,0);
});
test("owner loads private page with CSP", async()=>{
 const r=await run(good);assert.equal(r.status,200);const h=await r.text();
 assert.equal(r.headers.get("cache-control"),"no-store");assert.ok(!h.includes("__NONCE__"));
 assert.ok(r.headers.get("content-security-policy").includes(h.match(/script nonce="([^"]+)"/)[1]));
});
test("request boundaries",async()=>{
 assert.equal((await run(good,data,"https://other.example")).status,403);
 for(const bad of [{messages:[]},{...data,session:"../bad"},{messages:[{role:"system",content:"bad"}]},{...data,photo:"https://example.org/img"},{messages:[{role:"user",content:".".repeat(6001)}]}])assert.equal((await run(good,bad)).status,400);
 assert.equal(calls,0);
});
test("fast request, answer parsing and review with photo",async()=>{
 const r=await run(good,data);assert.deepEqual(await r.json(),{answer:"Sample answer",truncated:false});
 assert.equal(last.url,"https://brrrr.internal/chat");assert.equal(last.data.messages.length,1);assert.match(last.data.session,/^[a-zA-Z0-9-]+$/);
 const photo="data:image/jpeg;base64,/9j/2Q==";
 assert.equal((await run(good,{...data,mode:"review",photo})).status,200);
 assert.equal(last.data.messages.at(-1).content[1].image_url.url,photo);
 assert.equal(calls,2);
});
