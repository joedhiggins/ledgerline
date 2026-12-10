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

test('an unknown field and a bad cycle are reported', () => {
  const plan = JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8'));
  plan.secret = 'do not add';
  plan.taskOrders[0].projects[0].tasks[0].cycle = 'holiday';
  const errors = validatePlan(plan);
  assert.ok(errors.some((error) => error.includes('secret')));
  assert.ok(errors.some((error) => error.includes('cycle')));
});
