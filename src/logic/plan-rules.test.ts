import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { deletePerson } from './mutate';
import { loadRuleFindings } from './plan-rules';
import { validateProgram } from './validate';

describe('plan rules', () => {
  it('keeps rule entries on a round trip and defaults a missing enabled flag', () => {
    const parsed = validateProgram(JSON.parse(JSON.stringify(sampleProgram)));
    expect(parsed.rules.map((rule) => rule.id)).toEqual(['rule-load-85', 'rule-brooks-march', 'rule-review-buffer']);
    expect(parsed.rules[1]?.scope).toEqual({ kind: 'person', personId: 'person-brooks' });
    expect(parsed.rules[2]?.enabled).toBe(false);
    const withDefault = validateProgram({
      ...sampleProgram,
      rules: [{ id: 'rule-projects', text: 'No one on more than 3 projects at once.' }],
    });
    expect(withDefault.rules).toEqual([
      { id: 'rule-projects', text: 'No one on more than 3 projects at once.', enabled: true },
    ]);
  });

  it('rejects a bad rule and an unknown scope', () => {
    expect(() => validateProgram({
      ...sampleProgram,
      rules: [{ id: 'rule-bad', text: 'Keep the load down.', enabled: 'yes' }],
    })).toThrow(/enabled/);
    expect(() => validateProgram({
      ...sampleProgram,
      rules: [{ id: 'rule-bad', text: '   ', enabled: true }],
    })).toThrow(/text/);
    expect(() => validateProgram({
      ...sampleProgram,
      rules: [{ id: 'person-rivera', text: 'Keep the load down.', enabled: true }],
    })).toThrow(/Duplicate id/);
    expect(() => validateProgram({
      ...sampleProgram,
      rules: [{
        id: 'rule-bad',
        text: 'Keep the load down.',
        enabled: true,
        scope: { kind: 'person', personId: 'person-missing' },
      }],
    })).toThrow(/unknown person/);
    expect(() => validateProgram({
      ...sampleProgram,
      rules: [{
        id: 'rule-bad',
        text: 'Keep the load down.',
        enabled: true,
        check: { kind: 'custom', maxPercent: 85 },
      }],
    })).toThrow(/personLoadPercent/);
  });

  it('checks weekly load for enabled rules and clears a scope when that person is removed', () => {
    const hits = loadRuleFindings(sampleProgram).filter((finding) => finding.ruleId === 'rule-load-85');
    expect(hits.some((finding) => finding.personId === 'person-rivera')).toBe(true);
    const disabled = {
      ...sampleProgram,
      rules: sampleProgram.rules.map((rule) => ({ ...rule, enabled: false })),
    };
    expect(loadRuleFindings(disabled)).toEqual([]);
    const onlyRivera = {
      ...sampleProgram,
      rules: [{
        id: 'rule-one',
        text: 'Keep A. Rivera under 85% load.',
        enabled: true,
        scope: { kind: 'person' as const, personId: 'person-rivera' },
        check: { kind: 'personLoadPercent' as const, maxPercent: 85 },
      }],
    };
    expect(loadRuleFindings(onlyRivera).map((finding) => finding.personId)).toEqual(['person-rivera']);
    const removed = deletePerson(sampleProgram, 'person-brooks').program;
    const march = removed.rules.find((rule) => rule.id === 'rule-brooks-march');
    expect(march?.text).toContain('C. Brooks');
    expect(march?.scope).toBeUndefined();
    expect(removed.rules.find((rule) => rule.id === 'rule-load-85')?.check).toEqual({ kind: 'personLoadPercent', maxPercent: 85 });
  });
});
