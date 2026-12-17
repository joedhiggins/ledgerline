import { useEffect, useState } from 'react';
import { formatDayMonth } from '../logic/dates';
import { formatPercent, uid } from '../logic/format';
import { loadRuleFindings, replacePlanRules, ruleScopeLabel, type PlanRule, type PlanRuleScope } from '../logic/plan-rules';
import { useStore } from '../store';
import type { Program } from '../types';

type ScopeKind = 'plan' | PlanRuleScope['kind'];

export function PlanRules() {
  const { program, apply } = useStore();
  if (!program) return null;
  return <PlanRulesEditor program={program} onCommit={(rules, action) => apply(replacePlanRules(program, rules, action))} />;
}

function PlanRulesEditor({
  program,
  onCommit,
}: {
  program: Program;
  onCommit: (rules: PlanRule[], action: string) => void;
}) {
  const rules = program.rules;
  const findings = loadRuleFindings(program);
  const projects = program.taskOrders.flatMap((taskOrder) => taskOrder.projects);
  function commit(next: PlanRule[], action: string) {
    onCommit(next, action);
  }
  function patch(id: string, update: (rule: PlanRule) => PlanRule, action: string) {
    commit(rules.map((rule) => (rule.id === id ? update(rule) : rule)), action);
  }
  return (
    <section className="rules-panel" data-testid="plan-rules" aria-label="Plan rules">
      <div className="rule-actions">
        <h2>Plan rules</h2>
        <button
          type="button"
          className="primary"
          data-testid="add-rule"
          onClick={() => {
            const rule: PlanRule = { id: uid('rule'), text: 'New preference', enabled: true };
            commit([...rules, rule], 'Added a plan rule');
          }}
        >
          Add rule
        </button>
      </div>
      <p className="muted">
        Plain text, stored with the plan. A weekly load percent can also be checked with the same figure the people view uses.
      </p>
      {rules.length === 0 ? <p className="muted">No rules yet.</p> : (
        <ol className="rules-list">
          {rules.map((rule, index) => (
            <RuleRow
              key={rule.id}
              rule={rule}
              program={program}
              projects={projects}
              findings={findings.filter((item) => item.ruleId === rule.id)}
              canUp={index > 0}
              canDown={index < rules.length - 1}
              onText={(text) => patch(rule.id, (current) => ({ ...current, text }), 'Edited a plan rule')}
              onToggle={() => patch(rule.id, (current) => ({ ...current, enabled: !current.enabled }), currentEnabledLabel(rule))}
              onScope={(scope) => patch(rule.id, (current) => withScope(current, scope), 'Changed where a plan rule applies')}
              onCheck={(check) => patch(rule.id, (current) => withCheck(current, check), 'Changed a plan rule load check')}
              onUp={() => commit(moveRule(rules, index, -1), 'Reordered plan rules')}
              onDown={() => commit(moveRule(rules, index, 1), 'Reordered plan rules')}
              onDelete={() => commit(rules.filter((item) => item.id !== rule.id), 'Deleted a plan rule')}
            />
          ))}
        </ol>
      )}
    </section>
  );
}

function currentEnabledLabel(rule: PlanRule): string {
  return rule.enabled ? 'Disabled a plan rule' : 'Enabled a plan rule';
}

function withScope(rule: PlanRule, scope: PlanRuleScope | undefined): PlanRule {
  const next: PlanRule = { id: rule.id, text: rule.text, enabled: rule.enabled };
  if (scope) next.scope = scope;
  if (rule.check) next.check = rule.check;
  return next;
}

function withCheck(rule: PlanRule, check: PlanRule['check']): PlanRule {
  const next: PlanRule = { id: rule.id, text: rule.text, enabled: rule.enabled };
  if (rule.scope) next.scope = rule.scope;
  if (check) next.check = check;
  return next;
}

function moveRule(rules: PlanRule[], index: number, delta: number): PlanRule[] {
  const next = rules.slice();
  const target = index + delta;
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item!);
  return next;
}

function RuleRow({
  rule,
  program,
  projects,
  findings,
  canUp,
  canDown,
  onText,
  onToggle,
  onScope,
  onCheck,
  onUp,
  onDown,
  onDelete,
}: {
  rule: PlanRule;
  program: Program;
  projects: Program['taskOrders'][number]['projects'];
  findings: ReturnType<typeof loadRuleFindings>;
  canUp: boolean;
  canDown: boolean;
  onText: (text: string) => void;
  onToggle: () => void;
  onScope: (scope: PlanRuleScope | undefined) => void;
  onCheck: (check: PlanRule['check']) => void;
  onUp: () => void;
  onDown: () => void;
  onDelete: () => void;
}) {
  const [text, setText] = useState(rule.text);
  const [percent, setPercent] = useState(String(rule.check?.maxPercent ?? 85));
  useEffect(() => setText(rule.text), [rule.text]);
  useEffect(() => setPercent(String(rule.check?.maxPercent ?? 85)), [rule.check?.maxPercent]);
  const kind: ScopeKind = rule.scope?.kind ?? 'plan';
  return (
    <li className="rule-card" data-testid={`plan-rule-${rule.id}`}>
      <details>
        <summary>
          {rule.enabled ? 'Enabled' : 'Disabled'} · {ruleScopeLabel(program, rule)} · {rule.check ? `Max ${rule.check.maxPercent}% weekly load` : 'No threshold'} · {rule.text}
        </summary>
        <div className="rule-actions">
          <label>
            <input type="checkbox" checked={rule.enabled} onChange={onToggle} />
            Enabled
          </label>
          <button type="button" onClick={onUp} disabled={!canUp} aria-label="Move rule up">Up</button>
          <button type="button" onClick={onDown} disabled={!canDown} aria-label="Move rule down">Down</button>
          <button type="button" className="danger" onClick={onDelete}>Delete</button>
          <span className="muted">{ruleScopeLabel(program, rule)}</span>
        </div>
        <label className="field">
          Preference
          <textarea
            data-testid={`rule-text-${rule.id}`}
            value={text}
            aria-label="Plan rule text"
            onChange={(event) => setText(event.target.value)}
            onBlur={() => {
              const next = text.trim();
              if (!next) {
                setText(rule.text);
                return;
              }
              if (next !== rule.text) onText(next);
            }}
          />
        </label>
        <div className="rule-actions">
          <label className="field">
            Applies to
            <select
              aria-label="Where the rule applies"
              value={kind}
              onChange={(event) => onScope(scopeForKind(event.target.value as ScopeKind, rule, program))}
            >
              <option value="plan">Whole plan</option>
              <option value="person" disabled={program.people.length === 0}>A person</option>
              <option value="project" disabled={projects.length === 0}>A project</option>
              <option value="taskOrder" disabled={program.taskOrders.length === 0}>A task order</option>
            </select>
          </label>
          {rule.scope?.kind === 'person' && (
            <label className="field">
              Person
              <select
                aria-label="Person this rule applies to"
                value={rule.scope.personId}
                onChange={(event) => onScope({ kind: 'person', personId: event.target.value })}
              >
                {program.people.map((person) => (
                  <option key={person.id} value={person.id}>{person.name}</option>
                ))}
              </select>
            </label>
          )}
          {rule.scope?.kind === 'project' && (
            <label className="field">
              Project
              <select
                aria-label="Project this rule applies to"
                value={rule.scope.projectId}
                onChange={(event) => onScope({ kind: 'project', projectId: event.target.value })}
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>{project.name}</option>
                ))}
              </select>
            </label>
          )}
          {rule.scope?.kind === 'taskOrder' && (
            <label className="field">
              Task order
              <select
                aria-label="Task order this rule applies to"
                value={rule.scope.taskOrderId}
                onChange={(event) => onScope({ kind: 'taskOrder', taskOrderId: event.target.value })}
              >
                {program.taskOrders.map((taskOrder) => (
                  <option key={taskOrder.id} value={taskOrder.id}>{taskOrder.number}</option>
                ))}
              </select>
            </label>
          )}
          <label>
            <input
              type="checkbox"
              checked={Boolean(rule.check)}
              onChange={(event) => {
                if (!event.target.checked) onCheck(undefined);
                else onCheck({ kind: 'personLoadPercent', maxPercent: rule.check?.maxPercent ?? 85 });
              }}
            />
            Check weekly load
          </label>
          {rule.check && (
            <label className="field">
              Max percent
              <input
                type="number"
                min={1}
                step={1}
                aria-label="Maximum weekly load percent"
                value={percent}
                onChange={(event) => setPercent(event.target.value)}
                onBlur={() => {
                  const value = Number(percent);
                  if (!Number.isFinite(value) || value <= 0) {
                    setPercent(String(rule.check?.maxPercent ?? 85));
                    return;
                  }
                  const rounded = Math.round(value * 10) / 10;
                  if (rounded !== rule.check?.maxPercent) onCheck({ kind: 'personLoadPercent', maxPercent: rounded });
                }}
              />
            </label>
          )}
        </div>
        {rule.enabled && rule.check && findings.length === 0 && <p className="rule-ok">Within this load percent.</p>}
        {rule.enabled && findings.length > 0 && (
          <ul className="rule-miss" data-testid={`rule-findings-${rule.id}`}>
            {findings.map((finding) => (
              <li key={finding.personId}>
                {finding.personName} peaks at {formatPercent(finding.peakPercent)}
                {finding.peakWeek ? ` in the week of ${formatDayMonth(finding.peakWeek)}` : ''}
                {' '}(preference {formatPercent(finding.maxPercent)})
              </li>
            ))}
          </ul>
        )}
      </details>
    </li>
  );
}

function scopeForKind(kind: ScopeKind, rule: PlanRule, program: Program): PlanRuleScope | undefined {
  if (kind === 'plan') return undefined;
  if (kind === 'person') {
    const personId = rule.scope?.kind === 'person' ? rule.scope.personId : program.people[0]?.id;
    return personId ? { kind, personId } : undefined;
  }
  if (kind === 'project') {
    const projectId = rule.scope?.kind === 'project'
      ? rule.scope.projectId
      : program.taskOrders.flatMap((taskOrder) => taskOrder.projects)[0]?.id;
    return projectId ? { kind, projectId } : undefined;
  }
  const taskOrderId = rule.scope?.kind === 'taskOrder' ? rule.scope.taskOrderId : program.taskOrders[0]?.id;
  return taskOrderId ? { kind: 'taskOrder', taskOrderId } : undefined;
}
