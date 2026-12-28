import {PGlite} from '@electric-sql/pglite';
import {vector} from '@electric-sql/pglite-pgvector';
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
const db=new PGlite({extensions:{vector}});
await db.exec('CREATE EXTENSION vector');
// Bounded lexical vectors rank the already-authorized candidates; no document index is shared.
function embedding(s) {
  const bins=Array(128).fill(0);
  for(const word of s.toLowerCase().match(/[\p{L}\p{N}]+/gu)??[]){
    let h=0;for(const c of word)h=(Math.imul(h,31)+c.codePointAt(0))>>>0;
    bins[h%bins.length]++;
  }
  return JSON.stringify(bins);
}
export const close=()=>db.close();
export async function rank({query,excerpts}){
  if(typeof query!=='string'||!query.trim()||query.length>500||!Array.isArray(excerpts)||excerpts.length>8||excerpts.some(x=>typeof x!=='string'||x.length>1600))throw Error('Invalid rank input');
  const result=await db.query('SELECT ord-1 AS i FROM jsonb_array_elements_text($1::jsonb) WITH ORDINALITY AS c(v,ord) ORDER BY v::vector <=> $2::vector, ord',[JSON.stringify(excerpts.map(embedding)),embedding(query)]);
  return {indices:result.rows.map(r=>Number(r.i))};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  createServer(async(req,res)=>{
    if(req.method!=='POST'||req.url!=='/rank'||req.headers.origin){res.writeHead(403).end();return;}
    try{let data='',size=0;for await(const chunk of req){size+=chunk.length;if(size>64000)throw Error();data+=chunk;}
      const out=await rank(JSON.parse(data));res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'}).end(JSON.stringify(out));
    }catch{res.writeHead(400).end();}
  }).listen(18484,'127.0.0.1');
}
