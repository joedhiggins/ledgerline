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

test('a version 2 file may carry a fictional draft', () => {
  const plan = JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8'));
  const base = structuredClone(plan);
  delete base.drafts;
  delete base.activeDraftId;
  plan.schemaVersion = 2;
  plan.drafts = [{
    id: 'draft-harrow-slide',
    name: 'Slide the sensor trial',
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
    base,
    edits: [{
      id: 'set-task-fields:task-trial:start',
      op: 'set-task-fields',
      taskId: 'task-trial',
      fields: { start: '2026-05-04' },
    }, {
      id: 'set-person-fields:person-quinn:notes',
      op: 'set-person-fields',
      personId: 'person-quinn',
      fields: { notes: 'Fictional note: on site for the trial week.' },
    }, {
      id: 'set-rule-fields:rule-load:enabled',
      op: 'set-rule-fields',
      ruleId: 'rule-load',
      fields: { enabled: false },
    }],
  }];
  plan.activeDraftId = 'draft-harrow-slide';
  assert.deepEqual(validatePlan(plan), []);
});

test('version 1 cannot carry drafts, and an unknown edit is rejected', () => {
  const plan = JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8'));
  plan.schemaVersion = 1;
  plan.drafts = [];
  assert.ok(validatePlan(plan).some((error) => error.includes('schemaVersion 2')));
  const current = JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8'));
  current.schemaVersion = 2;
  current.drafts = [{
    id: 'draft-bad',
    name: 'Bad edit',
    createdAt: '2026-12-15T00:00:00.000Z',
    updatedAt: '2026-12-15T00:00:00.000Z',
    base: JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8')),
    edits: [{ id: 'edit-1', op: 'rewrite-everything' }],
  }];
  assert.ok(validatePlan(current).some((error) => error.includes('op')));
});

test('an unknown field and a bad cycle are reported', () => {
  const plan = JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8'));
  plan.secret = 'do not add';
  plan.taskOrders[0].projects[0].tasks[0].cycle = 'holiday';
  const errors = validatePlan(plan);
  assert.ok(errors.some((error) => error.includes('secret')));
  assert.ok(errors.some((error) => error.includes('cycle')));
});

test('a v2 export can carry a nonempty planId', () => {
  const plan = JSON.parse(readFileSync(path.join(here, '../../data/sample-program.json'), 'utf8'));
  assert.deepEqual(validatePlan({ ...plan, schemaVersion: 2, planId: 'plan-example' }), []);
  assert.ok(validatePlan({ ...plan, schemaVersion: 2, planId: '' }).length);
});

test('saved versions validate in plans and standalone history', () => {
  const plan = JSON.parse(readFileSync(path.join(here, 'example-plan.json'), 'utf8'));
  const item = { name: 'Harrow baseline', timestamp: '2026-06-20T14:00:00Z', plan };
  assert.deepEqual(validatePlan({ ...plan, snapshots: [item] }), []);
  assert.deepEqual(validatePlan({ snapshots: [item] }), []);
  for (const change of [{ name: ' ' }, { timestamp: '2026-02-30T14:00:00Z' }, { timestamp: 'today' },
    { note: 3 }, { plan: {} }, { plan: { ...plan, snapshots: [] } }]) {
    assert.ok(validatePlan({ ...plan, snapshots: [{ ...item, ...change }] }).length);
  }
});
