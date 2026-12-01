import test from 'node:test';
import assert from 'node:assert/strict';
import {handoffSceneState, renderHandoffScene} from '../dist/lot-handoff-scene.js';

const events = [
  {seq:1, lot:'A', action:'quality_recorded', revision:1, state:'RELEASED', offset_um:'1.76'},
  {seq:2, lot:'A', action:'quality_recorded', revision:2, state:'HOLD', offset_um:'4.28', limits_um:['0','3.00']},
  {seq:3, lot:'B', action:'quality_recorded', revision:1, state:'RELEASED', offset_um:'1.76'},
  {seq:4, lot:'B', action:'dispatch_committed'},
  {seq:5, lot:'A', action:'notification_delivered', revision:1, state:'RELEASED'},
  {seq:6, lot:'A', action:'dispatch_committed', revision:1},
];

test('selected event uses the latest quality record for that lot at that point', () => {
  assert.deepEqual(handoffSceneState(events, events[0]), {sheet:events[0], dispatched:0, unsafe:false});
  assert.deepEqual(handoffSceneState(events, events[3]), {sheet:events[2], dispatched:1, unsafe:false});
  assert.deepEqual(handoffSceneState(events, events[4]), {sheet:events[1], dispatched:0, unsafe:false});
  assert.deepEqual(handoffSceneState(events, events[5]), {sheet:events[1], dispatched:1, unsafe:true});
});

test('scene supports embedded offline images and escapes trace text', () => {
  const markup = renderHandoffScene({events, event:{...events[1], lot:'<oops>'}, assets:{inspection:'data:image/webp;base64,AAAA'}});
  assert.match(markup, /data:image\/webp;base64,AAAA/);
  assert.match(markup, /&lt;oops&gt;/);
  assert.doesNotMatch(markup, /<oops>/);
  assert.match(markup, /검사 대기/);
  assert.match(renderHandoffScene({events, event:events[5]}), /보류 중 지시 저장/);
});
