import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../docs/data-schema.json');

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolve(schema, root) {
  if (!schema || !schema.$ref) return schema;
  if (schema.$ref === '#') return root;
  const parts = schema.$ref.replace(/^#\//, '').split('/');
  let node = root;
  for (const part of parts) node = node?.[part];
  if (!node) return schema;
  const sibling = { ...schema };
  delete sibling.$ref;
  return { ...node, ...sibling };
}

function typeOk(value, type) {
  const kinds = Array.isArray(type) ? type : [type];
  return kinds.some((kind) => {
    if (kind === 'integer') return typeof value === 'number' && Number.isInteger(value);
    if (kind === 'number') return typeof value === 'number' && Number.isFinite(value);
    if (kind === 'string') return typeof value === 'string';
    if (kind === 'boolean') return typeof value === 'boolean';
    if (kind === 'array') return Array.isArray(value);
    if (kind === 'object') return isObject(value);
    if (kind === 'null') return value === null;
    return false;
  });
}

function check(value, schema, root, pointer, errors) {
  const rule = resolve(schema, root);
  if (!rule) return;
  if (Object.hasOwn(rule, 'const') && value !== rule.const) {
    errors.push(`${pointer} must be ${JSON.stringify(rule.const)}`);
  }
  if (rule.enum && !rule.enum.includes(value)) {
    errors.push(`${pointer} must be one of ${rule.enum.join(', ')}`);
  }
  if (rule.type && !typeOk(value, rule.type)) {
    const label = Array.isArray(rule.type) ? rule.type.join(' or ') : rule.type;
    errors.push(`${pointer} must be ${label}`);
    return;
  }
  if (typeof value === 'string') {
    if (rule.format === 'date-time' && (
      !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value.slice(0, 10)).toISOString().slice(0, 10) !== value.slice(0, 10)
    )) errors.push(`${pointer} must be an ISO date-time`);
    if (rule.minLength !== undefined && value.length < rule.minLength) errors.push(`${pointer} must not be empty`);
    if (rule.pattern && !new RegExp(rule.pattern).test(value)) errors.push(`${pointer} has the wrong format`);
  }
  if (typeof value === 'number') {
    if (rule.minimum !== undefined && value < rule.minimum) errors.push(`${pointer} is below ${rule.minimum}`);
    if (rule.exclusiveMinimum !== undefined && value <= rule.exclusiveMinimum) {
      errors.push(`${pointer} must be greater than ${rule.exclusiveMinimum}`);
    }
  }
  if (Array.isArray(value) && rule.items) {
    value.forEach((item, index) => check(item, rule.items, root, `${pointer}[${index}]`, errors));
  }
  if (isObject(value)) {
    for (const key of rule.required ?? []) {
      if (!Object.hasOwn(value, key)) errors.push(`${pointer}.${key} is required`);
    }
    if (rule.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!rule.properties?.[key]) errors.push(`${pointer}.${key} is not allowed`);
      }
    }
    for (const [key, child] of Object.entries(rule.properties ?? {})) {
      if (Object.hasOwn(value, key)) check(value[key], child, root, `${pointer}.${key}`, errors);
    }
  }
}

/**
 * The schema checks types. This checks the pairings it cannot:
 * a scope kind has only its matching id, rule text is not blank, and a check
 * is the weekly load percent. Person notes are a string on the person object.
 */
export function checkPlanRuleConsistency(data, errors) {
  if (!isObject(data) || !Object.hasOwn(data, 'rules') || !Array.isArray(data.rules)) return;
  data.rules.forEach((rule, index) => {
    if (!isObject(rule)) return;
    const pointer = `plan.rules[${index}]`;
    if (typeof rule.text === 'string' && rule.text.trim() === '') errors.push(`${pointer}.text must not be empty`);
    if (isObject(rule.scope)) {
      const kind = rule.scope.kind;
      const key = kind === 'person' ? 'personId' : kind === 'project' ? 'projectId' : kind === 'taskOrder' ? 'taskOrderId' : null;
      if (!key) errors.push(`${pointer}.scope.kind must be person, project, or taskOrder`);
      else {
        if (typeof rule.scope[key] !== 'string' || rule.scope[key].trim() === '') {
          errors.push(`${pointer}.scope.${key} must be a non-empty string`);
        }
        for (const extra of ['personId', 'projectId', 'taskOrderId']) {
          if (extra !== key && Object.hasOwn(rule.scope, extra)) {
            errors.push(`${pointer}.scope.${extra} is not used when kind is ${kind}`);
          }
        }
      }
    }
    if (isObject(rule.check) && rule.check.kind !== 'personLoadPercent') {
      errors.push(`${pointer}.check.kind must be personLoadPercent`);
    }
  });
}

function checkDraftEnvelope(data, schema, errors) {
  if (!isObject(data)) return;
  if (data.schemaVersion === 1 && (data.drafts !== undefined || data.activeDraftId !== undefined)) {
    errors.push('plan.drafts requires schemaVersion 2');
  }
  if (!Array.isArray(data.drafts)) return;
  data.drafts.forEach((draft, index) => {
    if (!isObject(draft) || !isObject(draft.base)) return;
    if (draft.base.drafts !== undefined || draft.base.activeDraftId !== undefined) {
      errors.push(`plan.drafts[${index}].base must not contain drafts`);
      return;
    }
    const nested = validatePlan(draft.base, schema);
    for (const error of nested) errors.push(error.replace(/^plan/, `plan.drafts[${index}].base`));
  });
}

export function validatePlan(data, schema = JSON.parse(readFileSync(schemaPath, 'utf8'))) {
  const errors = [];
  const historyOnly = isObject(data) && Object.keys(data).length === 1 && Object.hasOwn(data, 'snapshots');
  check(data, historyOnly ? schema.$defs.snapshotHistory : schema, schema, 'plan', errors);
  if (Array.isArray(data?.snapshots)) {
    data.snapshots.forEach((item, index) => {
      if (!isObject(item?.plan)) return;
      const nested = [];
      if ('snapshots' in item.plan) nested.push('plan must not contain nested snapshots');
      checkPlanRuleConsistency(item.plan, nested);
      checkDraftEnvelope(item.plan, schema, nested);
      for (const error of nested) errors.push(`plan.snapshots[${index}].${error}`);
    });
  }
  checkPlanRuleConsistency(data, errors);
  checkDraftEnvelope(data, schema, errors);
  return errors;
}

function main() {
  const file = process.argv[2];
  if (!file) {
    process.stderr.write('Usage: node skills/ledgerline-plan/validate-plan.mjs <plan.json>\n');
    process.exit(1);
  }
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    process.stderr.write(`Could not read JSON: ${error.message}\n`);
    process.exit(1);
  }
  const errors = validatePlan(data);
  if (errors.length === 0) {
    process.stdout.write(`${file} matches docs/data-schema.json\n`);
    return;
  }
  for (const error of errors) process.stderr.write(`${error}\n`);
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main();
}
