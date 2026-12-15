import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { validatePlan } from './validate-plan.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

test('the fictional Harrow example matches the schema', () => {
  const plan = JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8'));
  assert.deepEqual(validatePlan(plan), []);
});

test('the sample program matches the schema', () => {
  const plan = JSON.parse(readFileSync(path.join(here, '../../data/sample-program.json'), 'utf8'));
  assert.deepEqual(validatePlan(plan), []);
});

test('a version 1 plan without rules or notes still matches', () => {
  const plan = JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8'));
  plan.schemaVersion = 1;
  delete plan.rules;
  delete plan.people[0].notes;
  assert.deepEqual(validatePlan(plan), []);
});

test('a rule with a bad flag, blank text, or mismatched scope is reported', () => {
  const plan = JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8'));
  plan.rules = [
    { id: 'rule-bad', text: '   ', enabled: 'yes', scope: { kind: 'person', projectId: 'project-field' } },
    { id: 'rule-check', text: 'Keep each person under 90% load.', enabled: true, check: { kind: 'custom', maxPercent: 90 } },
  ];
  const errors = validatePlan(plan);
  assert.ok(errors.some((error) => error.includes('enabled') && error.includes('boolean')));
  assert.ok(errors.some((error) => error.includes('text')));
  assert.ok(errors.some((error) => error.includes('personId') || error.includes('kind is person')));
  assert.ok(errors.some((error) => error.includes('personLoadPercent')));
});

test('an unknown field and a bad cycle are reported', () => {
  const plan = JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8'));
  plan.secret = 'do not add';
  plan.taskOrders[0].projects[0].tasks[0].cycle = 'holiday';
  const errors = validatePlan(plan);
  assert.ok(errors.some((error) => error.includes('secret')));
  assert.ok(errors.some((error) => error.includes('cycle')));
});
