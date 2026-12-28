import test from 'node:test';
import assert from 'node:assert/strict';
import {lookupRoster} from './fast-tools.mjs';
test('conditional private reads respect updates, deletion, and bucket isolation',async()=>{
 let etag='one',bodies=0;const bucket={get:async(k,opts)=>!etag?null:opts?.onlyIf.etagDoesNotMatch===etag?{etag}:{etag,json:async()=>{bodies++;return {members:[{number:1,name:etag}]}}}};
 assert.equal((await lookupRoster(bucket,'one')).total_matches,1);
 assert.equal((await lookupRoster(bucket,'one')).total_matches,1);assert.equal(bodies,1);
 etag='two';assert.equal((await lookupRoster(bucket,'one')).total_matches,0);
 etag=null;await assert.rejects(lookupRoster(bucket,'two'));
});
