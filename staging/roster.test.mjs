import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import vm from 'node:vm';
import {searchRoster,searchProgram,syncProgram} from './roster.mjs';
const fixture={group:'BIA Members Only',date:'2026-12-19',expected_count:4,complete:false,members:[{number:1,name:'Cleo Example',review:false},{number:2,name:'River Example',review:false},{number:3,name:'Cleo Example',review:true}]};
test('case and accent normalization preserve duplicate records and review flags',()=>{
 const result=searchRoster(fixture,'  CLÉO   EXAMPLE ');
 assert.equal(result.match_type,'exact_normalized_name');
 assert.deepEqual(result.matches.map(m=>m.number),[1,3]);
 assert.equal(result.matches[1].review,true);
});
test('partial names are marked as possible matches',()=>{
 const result=searchRoster(fixture,'Example');
 assert.equal(result.match_type,'possible_name_match');assert.equal(result.total_matches,3);
});
test('missing names retain the incomplete-source warning',()=>{
 const result=searchRoster(fixture,'Missing Person');
 assert.equal(result.total_matches,0);assert.equal(result.match_type,'not_found_in_saved_list');
 assert.equal(result.source.complete,false);assert.equal(result.source.missing_entries,1);
 assert.match(result.caution,/does not prove nonmembership/);
});
test('invalid inputs cannot trigger a broad empty-name search',()=>{
 for(const value of ['',null,'---','x'.repeat(121)])assert.throws(()=>searchRoster(fixture,value));
});
test('large match sets report their full count and truncation',()=>{
 const result=searchRoster({...fixture,members:Array.from({length:30},(_,i)=>({number:i+1,name:'Alex Smith'}))},'Alex Smith');
 assert.equal(result.total_matches,30);assert.equal(result.matches.length,25);assert.equal(result.truncated,true);
});
test('workspace CLI reads its adjacent JSON and emits valid lookup results',()=>{
 const dir=mkdtempSync(join(tmpdir(),'brrrr-roster-'));
 try{
  writeFileSync(join(dir,'bia-members.json'),JSON.stringify(fixture));writeFileSync(join(dir,'bia-members-search.mjs'),searchProgram);
  const output=JSON.parse(execFileSync(process.execPath,[join(dir,'bia-members-search.mjs'),'Cleo Example'],{encoding:'utf8'}));
  assert.equal(output.matches[0].number,1);assert.equal(output.source.entry_count,3);
  new vm.Script(syncProgram);
 }finally{rmSync(dir,{recursive:true,force:true})}
});
