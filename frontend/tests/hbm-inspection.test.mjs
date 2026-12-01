import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { buildHbmFrames, hbmDecision } from '../dist/hbm-flow.js';
import { inspectionState, renderInspectionGraph } from '../dist/hbm-inspection.js';

const records = JSON.parse(readFileSync(new URL('../dist/hbm-recordings.json', import.meta.url)));

test('all recorded scenarios expose only the measurements and gate decision reached', () => {
  for (const record of records) {
    const frames = buildHbmFrames(record);
    for (let i = 0; i < frames.length; i++) {
      const seen = frames.slice(0, i + 1);
      const model = inspectionState(record, seen);
      assert.deepEqual(model.decision, hbmDecision(seen));
      if (!seen.some(event => event.sheet)) {
        assert.ok(model.rows.every(row => row.value === '—' && row.status === '대기'));
      }
    }
  }
});

test('a corrected reading updates the graph without inventing a gate decision', () => {
  const record = records.find(r => r.scenario === 'outside' && r.policy === 'recheck' && r.system === 'B1');
  const frames = buildHbmFrames(record);
  const revision = frames.findIndex(event => event.kind === 'revision');
  const before = inspectionState(record, frames.slice(0, revision));
  assert.equal(before.rows[2].value, '1.76');
  const after = inspectionState(record, frames.slice(0, revision + 1));
  assert.equal(after.rows[2].value, '4.28');
  assert.equal(after.decision.state, 'pending');
  assert.match(renderInspectionGraph(after), />규격 이탈</);
});

test('graph distinguishes missing measurements from out-of-range values and unsafe release', () => {
  const missing = records.find(r => r.scenario === 'missing');
  const frames = buildHbmFrames(missing);
  const revision = frames.findIndex(event => event.kind === 'revision');
  const chart = renderInspectionGraph(inspectionState(missing, frames.slice(0, revision + 1)));
  assert.match(chart, />확인 필요</);
  assert.match(chart, />미도착</);
  assert.doesNotMatch(chart, />규격 이탈</);
  const unsafe = records.find(r => r.scenario === 'outside' && r.policy === 'cached' && r.system === 'B0');
  assert.match(renderInspectionGraph(inspectionState(unsafe, buildHbmFrames(unsafe))), />위험 진행</);
});

test('movie shows the graph while the IR inset is open and follows the actual case cut', () => {
  const script = new URL('../../scripts/hbm_movie_states.mjs', import.meta.url).pathname;
  const frames = JSON.parse(execFileSync('node', [script], { maxBuffer: 8 * 1024 * 1024 }));
  assert.equal(frames.length, 360);
  assert.equal(frames.find(f => f.kind === 'extract').html, '');
  assert.match(frames.find(f => f.kind === 'scan').html, />측정 중</);
  assert.doesNotMatch(frames.find(f => f.kind === 'scan').html, /4\.28/);
  assert.equal(frames[164].model.rows[2].value, '1.76');
  assert.equal(frames[165].model.rows[2].value, '4.28');
  assert.match(frames[239].html, />진행 보류</);
  assert.match(frames[240].html, />진행 허가</);
  assert.equal(frames[240].model.rows[2].value, '2.40');
  assert.equal(frames.find(f => f.kind === 'return').html, '');
});

test('SVG escapes ledger text and skips the bar for an invalid value', () => {
  const model = inspectionState(records[0], buildHbmFrames(records[0]));
  model.rows[0] = {id: 'D1', value: '<img onerror=alert(1)>', state: 'warn', status: '미도착'};
  const graph = renderInspectionGraph(model);
  assert.ok(!graph.includes('<img'));
  assert.ok(graph.includes('&lt;img'));
  assert.doesNotMatch(graph, /NaN/);
  assert.equal((graph.match(/width="20"/g) || []).length, 3);
});
