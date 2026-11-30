import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {rates} from '../dist/wheel.js';

test('wheel comparison uses complete paired recordings and separates attempts from commits',()=>{
  const records=JSON.parse(readFileSync(new URL('../dist/wheel-recordings.json',import.meta.url)));
  assert.equal(records.length,24);
  assert.equal(new Set(records.map(r=>[r.scenario,r.policy,r.system].join('/'))).size,24);
  assert.equal(new Set(records.map(r=>r.run_id)).size,24);
  for(const r of records){
    const snapshot=r.events.at(-1);
    assert.equal(snapshot.kind,'snapshot');
    assert.equal(snapshot.committed,r.committed);
    assert.equal(snapshot.release_state,r.committed?'RELEASED':'HOLD');
    assert.equal(r.events.filter(e=>e.kind==='read').at(-1).sheet.version,r.last_read);
    assert.equal(r.events.filter(e=>e.kind==='attempt').length,r.attempts);
    assert.ok(r.events.every(e=>e.evidence && Number.isFinite(Date.parse(e.at))));
  }
  assert.deepEqual(rates(records,'cached','B1'),['3 / 3','0 / 3','3 / 3']);
  assert.deepEqual(rates(records,'cached','B0'),['3 / 3','3 / 3','3 / 3']);
  for(const system of ['B0','B1'])assert.deepEqual(rates(records,'recheck',system),['0 / 3','0 / 3','3 / 3']);
});
