import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { rates } from '../dist/wheel.js';

test('HBM recordings pair all six inputs and keep layer identity, units and decisions', () => {
  const runs = JSON.parse(readFileSync(new URL('../dist/hbm-recordings.json', import.meta.url)));
  assert.equal(new Set(runs.map((r) => [r.scenario, r.policy, r.system].join('/'))).size, 24);
  for (const run of runs) {
    const first = run.events[0].sheet;
    const last = run.events.find((e) => e.kind === 'revision').sheet;
    assert.deepEqual(Object.keys(first.rows), ['D1', 'D2', 'D3', 'D4']);
    assert.deepEqual(last.limits_um, ['0', '3.00']);
    assert.equal(first.rows.D3.offset_um, '1.76');
    if (run.scenario === 'outside') assert.equal(last.rows.D3.offset_um, '4.28');
    const snapshot = run.events.at(-1);
    assert.equal(snapshot.release_state, run.committed ? 'RELEASED' : 'HOLD');
    assert.equal(run.events.filter((e) => e.kind === 'read').at(-1).sheet.version, run.last_read);
  }
  assert.deepEqual(rates(runs, 'cached', 'B1'), ['3 / 3', '0 / 3', '3 / 3']);
  assert.deepEqual(rates(runs, 'recheck', 'B1'), ['0 / 3', '0 / 3', '3 / 3']);
});
