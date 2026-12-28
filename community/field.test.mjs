import test from 'node:test';
import assert from 'node:assert/strict';
import {rehab,quotes,invoice,visits} from './field.mjs';
test('material packs, bid omissions and invoice reconciliation',()=>{
 assert.equal(rehab({lines:[{task:'Floor',material:'Tile',unit:'sq ft',quantity:101,wastePct:10,packSize:20,packPrice:25}]}).total,150);
 assert.deepEqual(quotes({scope:['floor','paint'],bids:[{contractor:'A',lines:[{item:'floor',amount:12}]}]})[0].missing,['paint']);
 assert.equal(invoice({lines:[{quantity:2,unitPrice:3.15}],tax:0.25,statedTotal:6.54}).difference,-0.01);
});
test('open asymmetric trip uses supplied directional minutes',()=>{
 const r=visits({stops:['start','A','B'],minutes:[[0,15,2],[2,0,5],[2,3,0]],source:'Fixture matrix'});
 assert.equal(r.minutes,5);assert.deepEqual(r.stops,['start','B','A']);
});
