import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {keyEvent, policyPassed} from '../dist/lot-handoff.js';

const suite = JSON.parse(readFileSync(new URL('../dist/lot-handoff-example.json',import.meta.url)));
test('the initial comparison shows the selected lot stopping or committing at its production decision', () => {
  const testCase = suite.cases.find(entry=>entry.id === 'delayed_hold');
  assert.equal(keyEvent(testCase.policies.baseline.events,suite.lots.A).action,'dispatch_committed');
  assert.equal(keyEvent(testCase.policies.candidate.events,suite.lots.A).action,'dispatch_blocked');
  assert.equal(keyEvent(testCase.policies.candidate.events,suite.lots.B).action,'dispatch_committed');
});
test('pilot selection requires a passing verdict and evidence for every policy case', () => {
  assert.equal(policyPassed(suite,'candidate'),true);
  assert.equal(policyPassed(suite,'baseline'),false);
  const missing = structuredClone(suite);
  missing.cases[0].policies.candidate.events = [];
  assert.equal(policyPassed(missing,'candidate'),false);
  missing.cases[0].policies.candidate.events = [{}];
  missing.cases[0].policies.candidate.metrics.evidence_complete = false;
  assert.equal(policyPassed(missing,'candidate'),false);
  assert.equal(policyPassed({cases:[]},'candidate'),false);
});
