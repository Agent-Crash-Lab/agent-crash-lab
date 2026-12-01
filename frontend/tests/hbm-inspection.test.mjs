import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {buildHbmFrames,hbmDecision} from '../dist/hbm-flow.js';
import {inspectionState,renderInspectionPanel} from '../dist/hbm-inspection.js';
const records=JSON.parse(readFileSync(new URL('../dist/hbm-recordings.json',import.meta.url)));
test('all 24 scenarios show only measurements reached, and the recorded gate decision',()=>{
 for(const record of records){
  const frames=buildHbmFrames(record);
  for(let i=0;i<frames.length;i++){
   const seen=frames.slice(0,i+1),model=inspectionState(record,seen);
   assert.deepEqual(model.decision,hbmDecision(seen));
   if(!seen.some(e=>e.sheet))assert.ok(model.rows.every(r=>r.value==='—'&&r.status==='대기'));
   if(model.decision.state==='hold')assert.equal(model.stages.at(-1).status,'잠금 · 보류');
  }
 }
});
test('new ledger marks stale Agent evidence without prematurely approving or rejecting transport',()=>{
 const record=records.find(r=>r.scenario==='outside'&&r.policy==='recheck'&&r.system==='B1');
 const frames=buildHbmFrames(record),revision=frames.findIndex(e=>e.kind==='revision');
 const before=inspectionState(record,frames.slice(0,revision));
 assert.equal(before.rows[2].value,'1.76');
 const after=inspectionState(record,frames.slice(0,revision+1));
 assert.equal(after.rows[2].value,'4.28');assert.equal(after.stale,true);
 assert.equal(after.stages[4].status,'재조회 필요');assert.equal(after.decision.state,'pending');
 assert.equal(inspectionState(record,frames.slice(0,revision+2)).stale,false);
});
test('physical inspection completion does not imply measurement acceptance',()=>{
 const r=records[0],frames=buildHbmFrames(r),model=inspectionState(r,frames.slice(0,4),true);
 assert.equal(model.stages[3].status,'측정 완료');assert.ok(model.rows.every(r=>r.status==='대기'));
});
test('movie panel follows the actual case cut and never labels unsafe release as normal',()=>{
 const timeline=JSON.parse(execFileSync('node',[new URL('../../scripts/hbm_movie_states.mjs',import.meta.url).pathname],{maxBuffer:8*1024*1024}));
 assert.equal(timeline.length,360);
 assert.equal(timeline[0].model.rows[2].value,'—');assert.equal(timeline[164].model.rows[2].value,'1.76');
 assert.equal(timeline[165].model.rows[2].value,'4.28');
 assert.equal(timeline[239].model.decision.state,'hold');assert.equal(timeline[240].model.rows[2].value,'2.40');
 assert.equal(timeline[240].model.decision.state,'proceed');assert.equal(timeline[359].model.stages.at(-1).status,'완료');
 const bad=records.find(r=>r.scenario==='outside'&&r.policy==='cached'&&r.system==='B0');
 assert.equal(inspectionState(bad,buildHbmFrames(bad),true).stages[4].status,'위험 진행');
});
test('panel escapes record-provided text',()=>{
 const r={...records[0],lot:'<img onerror=alert(1)>'};
 assert.ok(!renderInspectionPanel(inspectionState(r,[])).includes('<img'));
});
