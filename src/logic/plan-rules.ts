import type { Mutation } from './mutate';
import { personPeaks } from './load';
import type { Person, Program } from '../types';

/**
 * Issue #9. Plain-text plan preferences.
 * `text` is the rule. `scope` and `check` are optional structure for later
 * review and for the one load figure the board already computes.
 * This is not a rules engine.
 */
export type PlanRuleScope =
  | { kind: 'person'; personId: string }
  | { kind: 'project'; projectId: string }
  | { kind: 'taskOrder'; taskOrderId: string };

/** Weekly load versus capacity, the same figure as the people view. */
export interface PlanRuleLoadCheck {
  kind: 'personLoadPercent';
  maxPercent: number;
}

export interface PlanRule {
  id: string;
  text: string;
  enabled: boolean;
  scope?: PlanRuleScope;
  check?: PlanRuleLoadCheck;
}

export interface LoadRuleFinding {
  ruleId: string;
  personId: string;
  personName: string;
  peakPercent: number;
  peakWeek: string | null;
  maxPercent: number;
}

function fail(message: string): never {
  throw new Error(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeScope(value: unknown, path: string): PlanRuleScope {
  if (!isRecord(value)) fail(`${path} must be an object.`);
  const kind = value.kind;
  if (kind !== 'person' && kind !== 'project' && kind !== 'taskOrder') {
    fail(`${path}.kind must be person, project, or taskOrder.`);
  }
  const key = kind === 'person' ? 'personId' : kind === 'project' ? 'projectId' : 'taskOrderId';
  const idValue = value[key];
  if (typeof idValue !== 'string' || idValue.trim() === '') fail(`${path}.${key} must be a non-empty string.`);
  for (const extra of ['personId', 'projectId', 'taskOrderId']) {
    if (extra !== key && value[extra] !== undefined) fail(`${path}.${extra} is not used when kind is ${kind}.`);
  }
  const id = idValue.trim();
  if (kind === 'person') return { kind, personId: id };
  if (kind === 'project') return { kind, projectId: id };
  return { kind: 'taskOrder', taskOrderId: id };
}

function normalizeCheck(value: unknown, path: string): PlanRuleLoadCheck {
  if (!isRecord(value)) fail(`${path} must be an object.`);
  if (value.kind !== 'personLoadPercent') fail(`${path}.kind must be personLoadPercent.`);
  const maxPercent = value.maxPercent;
  if (typeof maxPercent !== 'number' || !Number.isFinite(maxPercent) || maxPercent <= 0) {
    fail(`${path}.maxPercent must be a number greater than zero.`);
  }
  return { kind: 'personLoadPercent', maxPercent: Math.round(maxPercent * 10) / 10 };
}

function normalizePlanRule(value: unknown, path: string, ids: Set<string>): PlanRule {
  if (!isRecord(value)) fail(`${path} must be an object.`);
  if (typeof value.id !== 'string' || value.id.trim() === '') fail(`${path}.id must be a non-empty string.`);
  const id = value.id.trim();
  if (ids.has(id)) fail(`Duplicate id "${id}" at ${path}.id.`);
  ids.add(id);
  if (typeof value.text !== 'string') fail(`${path}.text must be a string.`);
  const text = value.text.trim();
  if (!text) fail(`${path}.text must be a non-empty string.`);
  if (value.enabled !== undefined && typeof value.enabled !== 'boolean') fail(`${path}.enabled must be a boolean.`);
  const scope = value.scope === undefined ? undefined : normalizeScope(value.scope, `${path}.scope`);
  const check = value.check === undefined ? undefined : normalizeCheck(value.check, `${path}.check`);
  return {
    id,
    text,
    enabled: value.enabled === undefined ? true : value.enabled,
    ...(scope ? { scope } : {}),
    ...(check ? { check } : {}),
  };
}

/** Issue #9. `rules` is optional on older files and becomes an array here. */
export function normalizePlanRules(value: unknown, ids: Set<string>): PlanRule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail('rules must be an array.');
  return value.map((item, index) => normalizePlanRule(item, `rules[${index}]`, ids));
}

export function assertRuleReferences(program: Program): void {
  const people = new Set(program.people.map((person) => person.id));
  const projects = new Set<string>();
  const taskOrders = new Set<string>();
  for (const taskOrder of program.taskOrders) {
    taskOrders.add(taskOrder.id);
    for (const project of taskOrder.projects) projects.add(project.id);
  }
  for (const [index, rule] of program.rules.entries()) {
    const scope = rule.scope;
    if (!scope) continue;
    const path = `rules[${index}].scope`;
    if (scope.kind === 'person' && !people.has(scope.personId)) {
      fail(`${path} refers to unknown person "${scope.personId}".`);
    }
    if (scope.kind === 'project' && !projects.has(scope.projectId)) {
      fail(`${path} refers to unknown project "${scope.projectId}".`);
    }
    if (scope.kind === 'taskOrder' && !taskOrders.has(scope.taskOrderId)) {
      fail(`${path} refers to unknown task order "${scope.taskOrderId}".`);
    }
  }
}

function personIdsForScope(program: Program, scope: PlanRuleScope | undefined): string[] {
  if (!scope) return program.people.map((person) => person.id);
  if (scope.kind === 'person') return [scope.personId];
  const ids = new Set<string>();
  for (const taskOrder of program.taskOrders) {
    if (scope.kind === 'taskOrder' && taskOrder.id !== scope.taskOrderId) continue;
    for (const project of taskOrder.projects) {
      if (scope.kind === 'project' && project.id !== scope.projectId) continue;
      for (const task of project.tasks) {
        for (const assignment of task.assignments) {
          if (assignment.hours > 0) ids.add(assignment.personId);
        }
      }
    }
  }
  return program.people.filter((person) => ids.has(person.id)).map((person) => person.id);
}

/**
 * Enabled `personLoadPercent` rules only. Compares each person's peak weekly
 * load (the people-view figure) with the rule's percent. Scope chooses which
 * people are included; it does not invent a second load calculation.
 */
export function loadRuleFindings(program: Program): LoadRuleFinding[] {
  const peaks = new Map(personPeaks(program).map((peak) => [peak.personId, peak]));
  const findings: LoadRuleFinding[] = [];
  for (const rule of program.rules) {
    if (!rule.enabled || rule.check?.kind !== 'personLoadPercent') continue;
    for (const personId of personIdsForScope(program, rule.scope)) {
      const peak = peaks.get(personId);
      const person = program.people.find((item) => item.id === personId);
      if (!peak || !person) continue;
      if (Math.round(peak.peakPercent) > rule.check.maxPercent) {
        findings.push({
          ruleId: rule.id,
          personId,
          personName: person.name,
          peakPercent: peak.peakPercent,
          peakWeek: peak.peakWeek,
          maxPercent: rule.check.maxPercent,
        });
      }
    }
  }
  return findings.sort((a, b) => b.peakPercent - a.peakPercent || a.personName.localeCompare(b.personName));
}

/** Drop scopes that point at something the plan just removed. The text stays. */
export function rulesWithoutScopes(rules: PlanRule[], drop: (scope: PlanRuleScope) => boolean): PlanRule[] {
  return rules.map((rule) => {
    if (!rule.scope || !drop(rule.scope)) return rule;
    const next: PlanRule = { id: rule.id, text: rule.text, enabled: rule.enabled };
    if (rule.check) next.check = rule.check;
    return next;
  });
}

export function replacePlanRules(program: Program, rules: PlanRule[], action: string): Mutation {
  return {
    program: { ...program, rules },
    action,
    directIds: new Set<string>(),
    requestedStarts: new Map<string, string>(),
    stable: true,
    cycles: [],
  };
}

export function ruleScopeLabel(program: Program, rule: PlanRule): string {
  const scope = rule.scope;
  if (!scope) return 'Whole plan';
  if (scope.kind === 'person') return personName(program.people, scope.personId);
  if (scope.kind === 'project') {
    for (const taskOrder of program.taskOrders) {
      const project = taskOrder.projects.find((item) => item.id === scope.projectId);
      if (project) return project.name;
    }
    return 'Missing project';
  }
  return program.taskOrders.find((item) => item.id === scope.taskOrderId)?.number ?? 'Missing task order';
}

function personName(people: Person[], id: string): string {
  return people.find((person) => person.id === id)?.name ?? 'Missing person';
}
