import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../docs/data-schema.json');

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function resolve(schema, root) {
  if (!schema || !schema.$ref) return schema;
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

export function validatePlan(data, schema = JSON.parse(readFileSync(schemaPath, 'utf8'))) {
  const errors = [];
  check(data, schema, schema, 'plan', errors);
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
