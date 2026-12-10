import { isIsoDate } from './dates';
import type { Program, TaskOrder, TaskOrderFunds } from '../types';

export interface FundsImportRow {
  line: number;
  taskOrderKey: string;
  fundedCost: number;
  fundedFee: number;
  invoiced: number;
  incurredNotBilled: number;
  asOf: string;
}

export interface FundsParse {
  rows: FundsImportRow[];
  errors: string[];
}

export type FundsPreviewStatus = 'changed' | 'unchanged' | 'unmatched';

export interface FundsPreviewRow {
  line: number;
  status: FundsPreviewStatus;
  taskOrderKey: string;
  taskOrderId?: string;
  label?: string;
  asOf: string;
  detail: string;
}

const FIELD_KEYS: Record<string, 'taskOrder' | 'fundedCost' | 'fundedFee' | 'invoiced' | 'incurredNotBilled' | 'asOf' | 'ignore'> = {
  taskorder: 'taskOrder',
  taskordernumber: 'taskOrder',
  taskorderid: 'taskOrder',
  taskordername: 'taskOrder',
  number: 'taskOrder',
  name: 'taskOrder',
  fundedcost: 'fundedCost',
  fundedfee: 'fundedFee',
  invoiced: 'invoiced',
  incurrednotbilled: 'incurredNotBilled',
  inb: 'incurredNotBilled',
  asof: 'asOf',
  asofdate: 'asOf',
  balance: 'ignore',
  total: 'ignore',
  forecast: 'ignore',
  fundedinvoiced: 'ignore',
  fundedexecuted: 'ignore',
  fundedforecasted: 'ignore',
  projected: 'ignore',
  underoverrun: 'ignore',
  overrun: 'ignore',
  percent: 'ignore',
};

export function parseMoney(raw: string): number | null {
  let text = raw.trim();
  if (!text || text === '—' || text === '-') return null;
  let negative = false;
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true;
    text = text.slice(1, -1).trim();
  }
  text = text.replace(/[$,\s]/g, '');
  if (text.startsWith('+')) text = text.slice(1);
  if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1);
  }
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  return negative ? -value : value;
}

export function parseImportDate(raw: string): string | null {
  const text = raw.trim();
  if (isIsoDate(text)) return text;
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!us) return null;
  const iso = `${us[3]}-${us[1]!.padStart(2, '0')}-${us[2]!.padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : null;
}

function headerKey(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else quoted = !quoted;
    } else if (char === ',' && !quoted) {
      cells.push(current.trim());
      current = '';
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
}

function fieldMap(keys: string[]): Record<string, number> {
  const columns: Record<string, number> = {};
  keys.forEach((key, index) => {
    const field = FIELD_KEYS[headerKey(key)];
    if (field && field !== 'ignore' && columns[field] === undefined) columns[field] = index;
  });
  return columns;
}

function rowFromFields(fields: Record<string, string>, line: number, errors: string[]): FundsImportRow | null {
  const taskOrderKey = fields.taskOrder?.trim() ?? '';
  const asOf = parseImportDate(fields.asOf ?? '');
  const fundedCost = parseMoney(fields.fundedCost ?? '');
  const fundedFee = parseMoney(fields.fundedFee ?? '');
  const invoiced = parseMoney(fields.invoiced ?? '');
  const incurredNotBilled = parseMoney(fields.incurredNotBilled ?? '');
  if (!taskOrderKey) {
    errors.push(`Line ${line}: task_order is empty.`);
    return null;
  }
  if (!asOf) {
    errors.push(`Line ${line}: as_of must be a date such as 2026-12-06.`);
    return null;
  }
  if (fundedCost === null || fundedFee === null || invoiced === null || incurredNotBilled === null) {
    errors.push(`Line ${line}: funded_cost, funded_fee, invoiced, and incurred_not_billed must be numbers.`);
    return null;
  }
  return { line, taskOrderKey, fundedCost, fundedFee, invoiced, incurredNotBilled, asOf };
}

function parseFundsCsv(text: string): FundsParse {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length === 0) return { rows: [], errors: ['The file is empty.'] };
  const columns = fieldMap(splitCsvLine(lines[0]!));
  const errors: string[] = [];
  for (const name of ['taskOrder', 'fundedCost', 'fundedFee', 'invoiced', 'incurredNotBilled', 'asOf']) {
    if (columns[name] === undefined) errors.push(`Add a ${name === 'taskOrder' ? 'task_order' : name === 'asOf' ? 'as_of' : name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)} column.`);
  }
  if (errors.length > 0) return { rows: [], errors };
  const rows: FundsImportRow[] = [];
  for (let index = 1; index < lines.length; index += 1) {
    const cells = splitCsvLine(lines[index]!);
    const fields: Record<string, string> = {};
    for (const [field, column] of Object.entries(columns)) fields[field] = cells[column] ?? '';
    const row = rowFromFields(fields, index + 1, errors);
    if (row) rows.push(row);
  }
  return { rows, errors };
}

function valuesOf(record: Record<string, unknown>): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    const field = FIELD_KEYS[headerKey(key)];
    if (!field || field === 'ignore' || fields[field] !== undefined) continue;
    fields[field] = value === null || value === undefined ? '' : String(value);
  }
  return fields;
}

function parseFundsJson(text: string): FundsParse {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { rows: [], errors: ['That JSON could not be parsed.'] };
  }
  const list = Array.isArray(data)
    ? data
    : data && typeof data === 'object' && Array.isArray((data as { rows?: unknown }).rows)
      ? (data as { rows: unknown[] }).rows
      : data && typeof data === 'object' && Array.isArray((data as { funds?: unknown }).funds)
        ? (data as { funds: unknown[] }).funds
        : null;
  if (!list) return { rows: [], errors: ['JSON must be an array of funds rows, or an object with a rows or funds array.'] };
  const rows: FundsImportRow[] = [];
  const errors: string[] = [];
  list.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      errors.push(`Row ${index + 1} must be an object.`);
      return;
    }
    const row = rowFromFields(valuesOf(item as Record<string, unknown>), index + 1, errors);
    if (row) rows.push(row);
  });
  return { rows, errors };
}

export function parseFundsText(text: string, filename = ''): FundsParse {
  const trimmed = text.trim();
  if (filename.toLowerCase().endsWith('.json') || trimmed.startsWith('[') || trimmed.startsWith('{')) return parseFundsJson(text);
  return parseFundsCsv(text);
}

export function matchTaskOrder(program: Program, key: string): TaskOrder | null {
  const norm = key.trim().toLowerCase();
  return program.taskOrders.find((taskOrder) =>
    taskOrder.id.toLowerCase() === norm
    || taskOrder.number.toLowerCase() === norm
    || taskOrder.title.toLowerCase() === norm,
  ) ?? null;
}

function sameFunds(current: TaskOrderFunds | undefined, row: FundsImportRow): boolean {
  if (!current) return false;
  return current.fundedCost === row.fundedCost
    && current.fundedFee === row.fundedFee
    && current.invoiced === row.invoiced
    && current.incurredNotBilled === row.incurredNotBilled
    && current.asOf === row.asOf;
}

export function previewFundsImport(program: Program, rows: FundsImportRow[]): FundsPreviewRow[] {
  return rows.map((row) => {
    const taskOrder = matchTaskOrder(program, row.taskOrderKey);
    if (!taskOrder) {
      return {
        line: row.line,
        status: 'unmatched',
        taskOrderKey: row.taskOrderKey,
        asOf: row.asOf,
        detail: 'No task order has this id, number, or title.',
      };
    }
    const changed = !sameFunds(taskOrder.funds, row);
    return {
      line: row.line,
      status: changed ? 'changed' : 'unchanged',
      taskOrderKey: row.taskOrderKey,
      taskOrderId: taskOrder.id,
      label: `${taskOrder.number} · ${taskOrder.title}`,
      asOf: row.asOf,
      detail: changed ? 'Will replace the stored funds status.' : 'Already matches the stored funds status.',
    };
  });
}

export function applyFundsImport(program: Program, rows: FundsImportRow[]): Program {
  const byId = new Map<string, FundsImportRow>();
  for (const row of rows) {
    const taskOrder = matchTaskOrder(program, row.taskOrderKey);
    if (taskOrder) byId.set(taskOrder.id, row);
  }
  return {
    ...program,
    taskOrders: program.taskOrders.map((taskOrder) => {
      const row = byId.get(taskOrder.id);
      if (!row) return taskOrder;
      return {
        ...taskOrder,
        funds: {
          fundedCost: row.fundedCost,
          fundedFee: row.fundedFee,
          invoiced: row.invoiced,
          incurredNotBilled: row.incurredNotBilled,
          asOf: row.asOf,
        },
      };
    }),
  };
}
