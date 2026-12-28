export const embeddingModel='@cf/baai/bge-small-en-v1.5';
export async function embeddings(ai,text){
 const result=await ai.run(embeddingModel,{text});
 if(!Array.isArray(result.data)||result.data.length!==text.length||result.data.some(row=>!Array.isArray(row)||row.length!==384||row.some(x=>!Number.isFinite(x))))throw Error('Invalid embedding dimensions.');
 return result.data;
}
export function fusion(lexical,semantic){
 const scores=new Map();
 for(const group of [lexical,semantic])group.forEach((item,index)=>{
   const key=JSON.stringify([item.doc,item.fragment]),prior=scores.get(key);
   scores.set(key,{item,score:(prior?.score??0)+1/(60+index+1)});
 });
 return [...scores.values()].sort((a,b)=>b.score-a.score).slice(0,4).map(x=>x.item);
}
