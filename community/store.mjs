import {fusion} from './semantic.mjs';
import {label} from './field.mjs';
import {ToolInputError} from '../staging/frontend/fast-tools.mjs';

export class ApiError extends Error {
  constructor(status,message){super(message);this.status=status;}
}
export const id=value=>label(value,80);
const utc=()=>new Date().toISOString();
export class WorkspaceStore {
  constructor(sql,transaction) {
    this.sql=sql;
    this.transaction=transaction;
    sql.exec(`CREATE TABLE IF NOT EXISTS workflows(id TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,plan TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workflow_results(id TEXT NOT NULL,step INTEGER NOT NULL,result TEXT NOT NULL,PRIMARY KEY(id,step));
      CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, request_id TEXT UNIQUE, project TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, created TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS project_events ON events(project,seq);
      CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY,mime TEXT NOT NULL,bytes BLOB NOT NULL,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS file_labels(id TEXT PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS embeddings(doc TEXT NOT NULL,fragment INTEGER NOT NULL,vector BLOB NOT NULL,PRIMARY KEY(doc,fragment));
      CREATE TABLE IF NOT EXISTS documents(doc TEXT PRIMARY KEY,title TEXT NOT NULL,source TEXT NOT NULL,body TEXT NOT NULL,created TEXT NOT NULL);
      CREATE VIRTUAL TABLE IF NOT EXISTS passages USING fts5(doc UNINDEXED,fragment UNINDEXED,body);
      CREATE TABLE IF NOT EXISTS job_retries(request_id TEXT PRIMARY KEY,attempts INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS jobs(request_id TEXT PRIMARY KEY,project TEXT NOT NULL,through INTEGER NOT NULL,status TEXT NOT NULL,result TEXT,created TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS quota(day TEXT PRIMARY KEY,calls INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY,action TEXT NOT NULL,created TEXT NOT NULL);`);
  }
  rows(statement,...args){return this.sql.exec(statement,...args).toArray();}
  log(action){
    this.sql.exec('INSERT INTO audit(action,created) VALUES(?,?)',action,utc());
    this.sql.exec('DELETE FROM audit WHERE seq <= (SELECT max(seq)-1000 FROM audit)');
  }
  charge(units=1,limit=500) {
    const today=utc().slice(0,10);
    this.transaction(()=>{
      this.sql.exec('DELETE FROM quota WHERE day<?',today);
      const used=this.rows('SELECT calls FROM quota WHERE day=?',today)[0]?.calls??0;
      if(used+units>limit)throw new ApiError(429,'Daily workspace limit reached.');
      this.sql.exec('INSERT OR REPLACE INTO quota VALUES(?,?)',today,used+units);
    });
  }
  append({requestId,project,kind,data}) {
    const key=id(requestId), p=id(project);
    if(!['lead','note','deal','research','rehab','quotes','invoice','visits'].includes(kind))throw new ToolInputError('Unknown record type.');
    const payload=JSON.stringify(data);
    if(!payload||payload.length>30000)throw new ToolInputError('Record too large.');
    return this.transaction(()=>{
      const old=this.rows('SELECT * FROM events WHERE request_id=?',key)[0];
      if(old) {
        if(old.project!==p||old.kind!==kind||old.data!==payload)throw new ApiError(409,'Request ID already used.');
        return {seq:old.seq};
      }
      if(this.rows('SELECT count(*) AS n FROM events')[0].n>=2000)throw new ApiError(409,'Workspace record limit reached.');
      this.sql.exec('INSERT INTO events(request_id,project,kind,data,created) VALUES(?,?,?,?,?)',key,p,kind,payload,utc());
      const seq=this.rows('SELECT last_insert_rowid() AS seq')[0].seq;
      this.log('record.'+kind);return {seq};
    });
  }
  workflow({requestId,fingerprint,plan}){
    const key=id(requestId);
    const current=this.rows('SELECT * FROM workflows WHERE id=?',key)[0];
    if(current&&current.fingerprint!==fingerprint)throw new ApiError(409,'Choose a new workflow ID for changed inputs.');
    if(!current&&!plan)return null;
    if(!current){
      if(this.rows('SELECT count(*) AS n FROM workflows')[0].n>=250)throw new ApiError(409,'Workflow capacity reached.');
      this.sql.exec('INSERT INTO workflows VALUES(?,?,?)',key,fingerprint,JSON.stringify(plan));
    }
    return {plan:current?JSON.parse(current.plan):plan,results:this.rows('SELECT result FROM workflow_results WHERE id=? ORDER BY step',key).map(r=>JSON.parse(r.result))};
  }
  checkpoint({requestId,step,result}){
    const data=JSON.stringify(result);
    if(data.length>500000)throw new ApiError(413,'Workflow output exceeds pilot limit.');
    this.sql.exec('INSERT OR IGNORE INTO workflow_results VALUES(?,?,?)',id(requestId),step,data);
    return JSON.parse(this.rows('SELECT result FROM workflow_results WHERE id=? AND step=?',requestId,step)[0].result);
  }
  savedResearch({requestId,project,source}){
    const row=this.rows('SELECT project,kind,data FROM events WHERE request_id=?',id(requestId))[0];
    if(!row)return null;
    const result=JSON.parse(row.data);
    if(row.project!==id(project)||row.kind!=='research'||result.source!==source)throw new ApiError(409,'Request ID already used.');
    return result;
  }
  history(project,after=0) {
    if(!Number.isSafeInteger(after)||after<0)throw new ToolInputError('Invalid cursor.');
    return this.rows('SELECT seq,kind,data,created FROM events WHERE project=? AND seq>? ORDER BY seq LIMIT 50',id(project),after).map(r=>({...r,data:JSON.parse(r.data)}));
  }
  portfolio() {
    return this.rows('SELECT project,count(*) AS records,max(created) AS updated FROM events GROUP BY project ORDER BY updated DESC');
  }
  files(before) {
    if(before!==undefined&&(!Number.isSafeInteger(before)||before<1))throw new ToolInputError('Invalid file cursor.');
    const rows=this.rows('SELECT f.rowid AS cursor,f.id,l.name,f.mime,length(f.bytes) AS size,f.created FROM files f LEFT JOIN file_labels l ON l.id=f.id WHERE f.rowid<? ORDER BY f.rowid DESC LIMIT 51',before??Number.MAX_SAFE_INTEGER);
    const files=rows.slice(0,50);
    return {files,next:rows.length>50?files[49].cursor:null};
  }
  saveFile(key,mime,bytes,name) {
    return this.transaction(()=>{
      if(name)this.sql.exec('INSERT OR IGNORE INTO file_labels VALUES(?,?)',key,label(name,180));
      if(this.rows('SELECT id FROM files WHERE id=?',key).length)return {id:key};
      const used=this.rows('SELECT coalesce(sum(length(bytes)),0) AS size FROM files')[0].size;
      if(used+bytes.byteLength>16*1024*1024)throw new ApiError(413,'Workspace file limit reached.');
      this.sql.exec('INSERT INTO files VALUES(?,?,?,?)',key,mime,bytes,utc());this.log('file.save');return {id:key};
    });
  }
  file(key){
    const file=this.rows('SELECT mime,bytes FROM files WHERE id=?',key)[0];
    if(!file)throw new ApiError(404,'File unavailable.');
    return new Response(file.bytes,{headers:{'Content-Type':file.mime,'Content-Disposition':'attachment','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
  }
  document({requestId,title,source,body}) {
    const key=id(requestId), name=label(title), ref=label(source,500), text=label(body,12000);
    return this.transaction(()=>{
      const existing=this.rows('SELECT * FROM documents WHERE doc=?',key)[0];
      if(existing){
        if(existing.title!==name||existing.source!==ref||existing.body!==text)throw new ApiError(409,'Document ID already used.');
        return {doc:key};
      }
      if(this.rows('SELECT count(*) AS n FROM documents')[0].n>=250)throw new ApiError(409,'Document capacity reached.');
      this.sql.exec('INSERT INTO documents VALUES(?,?,?,?,?)',key,name,ref,text,utc());
      const words=text.split(/\s+/);let chunk='',n=0;
      const insert=()=>this.sql.exec('INSERT INTO passages(doc,fragment,body) VALUES(?,?,?)',key,++n,chunk);
      for(const word of words){
        if(word.length>1500)throw new ToolInputError('Document contains an oversized word.');
        if(chunk.length+word.length>850&&chunk){insert();chunk='';}
        chunk+=(chunk?' ':'')+word;
      }
      if(chunk)insert();this.log('document.add');return {doc:key};
    });
  }
  missing(doc){
    return this.rows('SELECT p.doc,p.fragment,p.body FROM passages p LEFT JOIN embeddings e ON e.doc=p.doc AND e.fragment=p.fragment WHERE p.doc=? AND e.doc IS NULL ORDER BY p.fragment LIMIT 24',id(doc));
  }
  index(doc,entries){
    this.transaction(()=>{
      if(this.rows('SELECT count(*) AS n FROM embeddings')[0].n+entries.length>1000)throw new ApiError(409,'Semantic pilot capacity reached.');
      for(const {fragment,vector} of entries){
        if(vector.length!==384||vector.some(x=>!Number.isFinite(x)))throw new ToolInputError('Invalid vector.');
        const norm=Math.hypot(...vector)||1;
        this.sql.exec('INSERT OR IGNORE INTO embeddings VALUES(?,?,?)',doc,fragment,Float32Array.from(vector,x=>x/norm).buffer);
      }
    });
  }
  passageContext(doc,fragment){
    if(!Number.isSafeInteger(fragment)||fragment<1)throw new ToolInputError('Select a cited passage.');
    const key=id(doc);
    if(!this.rows('SELECT 1 FROM passages WHERE doc=? AND fragment=?',key,fragment).length)throw new ApiError(404,'Passage unavailable.');
    return this.rows('SELECT d.title,d.source,d.created AS indexedAt,p.doc,p.fragment,p.body AS excerpt FROM passages p JOIN documents d ON d.doc=p.doc WHERE p.doc=? AND p.fragment BETWEEN ? AND ? ORDER BY p.fragment',key,fragment-1,fragment+1)
      .map(row=>({...row,retrievedAt:utc(),limitation:'Submitted passage with neighboring context. Verify source and effective date.'}));
  }
  hybrid(query,vector){
    const lexical=this.search(query);
    if(!Array.isArray(vector)||vector.length!==384)return lexical;
    const best=[];
    for(const row of this.sql.exec('SELECT doc,fragment,vector FROM embeddings')){
      const values=new Float32Array(row.vector);let score=0;
      for(let i=0;i<values.length;i++)score+=values[i]*vector[i];
      if(best.length===4&&score<=best[3].score)continue;
      best.push({doc:row.doc,fragment:row.fragment,score});best.sort((a,b)=>b.score-a.score);best.length=Math.min(4,best.length);
    }
    const hits=best.flatMap(row=>this.rows('SELECT d.title,d.source,d.created AS indexedAt,p.doc,p.fragment,p.body AS excerpt FROM passages p JOIN documents d ON d.doc=p.doc WHERE p.doc=? AND p.fragment=?',row.doc,row.fragment)).map(hit=>({...hit,retrievedAt:utc(),limitation:'Submitted document excerpt. Verify edition and effective date.'}));
    return fusion(lexical,hits);
  }
  search(query) {
    const terms=label(query,500).match(/[\p{L}\p{N}]+/gu)?.slice(0,12);
    if(!terms?.length)return [];
    return this.rows(`SELECT d.title,d.source,d.created AS indexedAt,p.doc,p.fragment,p.body AS excerpt
      FROM passages p JOIN documents d ON d.doc=p.doc WHERE passages MATCH ? ORDER BY bm25(passages) LIMIT 4`,
      terms.map(t=>'"'+t+'"').join(' OR ')).map(hit=>({...hit,retrievedAt:utc(),limitation:"Excerpt from a submitted document. Check the source, edition and effective date."}));
  }
  enqueue({requestId,project}) {
    const key=id(requestId),p=id(project);
    const existing=this.rows('SELECT project FROM jobs WHERE request_id=?',key)[0];
    if(existing){
      if(existing.project!==p)throw new ApiError(409,'Job ID already used.');
      return this.job(key);
    }
    if(this.rows('SELECT count(*) AS n FROM jobs')[0].n>=250)throw new ApiError(409,'Report capacity reached.');
    const rows=this.rows('SELECT count(*) AS n,max(seq) AS through FROM events WHERE project=?',p)[0];
    if(!rows.n)throw new ApiError(404,'Project has no records.');
    if(rows.n>150)throw new ApiError(413,'Report scope exceeds 150 records.');
    this.sql.exec("INSERT INTO jobs VALUES(?,?,?,'queued',NULL,?)",key,p,rows.through,utc());
    this.log('report.queue');return this.job(key);
  }
  job(key) {
    const row=this.rows('SELECT * FROM jobs WHERE request_id=?',id(key))[0];
    if(!row)throw new ApiError(404,'Report unavailable.');
    return {id:row.request_id,project:row.project,through:row.through,status:row.status,result:row.result?JSON.parse(row.result):null};
  }
  pending(){return this.rows("SELECT request_id FROM jobs WHERE status IN ('queued','assembling') ORDER BY rowid LIMIT 1")[0]?.request_id;}
  jobFailure(key){
    return this.transaction(()=>{
      this.sql.exec('INSERT INTO job_retries VALUES(?,1) ON CONFLICT(request_id) DO UPDATE SET attempts=attempts+1',key);
      const attempts=this.rows('SELECT attempts FROM job_retries WHERE request_id=?',key)[0].attempts;
      if(attempts>=3){
        this.sql.exec("UPDATE jobs SET status='failed' WHERE request_id=?",key);this.log('report.failed');
      }
      return attempts;
    });
  }
  advance(){
    const key=this.pending();if(!key)return;
    this.transaction(()=>{
      const job=this.job(key);
      if(job.status==='queued'){this.sql.exec("UPDATE jobs SET status='assembling' WHERE request_id=?",key);return;}
      const entries=this.rows('SELECT kind,data,created FROM events WHERE project=? AND seq<=? ORDER BY seq',job.project,job.through).map(r=>({...r,data:JSON.parse(r.data)}));
      const report={project:job.project,through:job.through,generated:utc(),entries};
      const result=JSON.stringify(report);
      if(result.length>500000){this.sql.exec("UPDATE jobs SET status='too_large' WHERE request_id=?",key);this.log('report.too_large');return;}
      this.sql.exec("UPDATE jobs SET status='complete',result=? WHERE request_id=?",result,key);this.log('report.complete');
    });
  }
}
