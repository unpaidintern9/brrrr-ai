import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {rank,close} from './vector.mjs';
test('pgvector ranks scoped excerpts by lexical cosine distance',async()=>assert.deepEqual(await rank({query:'rehab',excerpts:['mortgage payment','rehab']}),{indices:[1,0]}));

after(close);
