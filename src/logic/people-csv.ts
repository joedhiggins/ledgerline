import { uid } from './format';
import { dailyCapacityHours, weeklyCapacityFromDaily } from './people';
import { categoryName } from './tree';
import type { Person, Program } from '../types';

export interface PeopleCsvRow {
  name: string;
  laborCategory: string;
  rate: number;
  capacityHours: number;
  line: number;
  /** Set when the file has a notes column. Empty string means the cell was blank. */
  notes?: string;
}

export interface PeopleCsvParse {
  rows: PeopleCsvRow[];
  errors: string[];
}

const CATEGORY_COLORS = ['#3d6b8c', '#1f6f6a', '#6e5433', '#684882', '#a36b24', '#5c6570', '#8d4a4a', '#3e5c49'];

function headerKey(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const HEADER_FIELDS: Record<string, 'name' | 'laborCategory' | 'rate' | 'capacityHours' | 'notes'> = {
  name: 'name',
  person: 'name',
  laborcategory: 'laborCategory',
  category: 'laborCategory',
  rate: 'rate',
  hourlyrate: 'rate',
  burdenedrate: 'rate',
  capacityhours: 'capacityHours',
  capacity: 'capacityHours',
  dailyhours: 'capacityHours',
  hoursperday: 'capacityHours',
  notes: 'notes',
  note: 'notes',
};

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

export function parsePeopleCsv(text: string): PeopleCsvParse {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim() !== '');
  if (lines.length === 0) return { rows: [], errors: ['The CSV is empty.'] };
  const header = splitCsvLine(lines[0]!).map(headerKey);
  const columns = {
    name: header.indexOf('name'),
    laborCategory: header.findIndex((cell) => HEADER_FIELDS[cell] === 'laborCategory'),
    rate: header.findIndex((cell) => HEADER_FIELDS[cell] === 'rate'),
    capacityHours: header.findIndex((cell) => HEADER_FIELDS[cell] === 'capacityHours'),
    notes: header.findIndex((cell) => HEADER_FIELDS[cell] === 'notes'),
  };
  const errors: string[] = [];
  if (columns.name < 0) errors.push('Add a name column.');
  if (columns.laborCategory < 0) errors.push('Add a labor_category column.');
  if (columns.rate < 0) errors.push('Add a rate column.');
  if (columns.capacityHours < 0) errors.push('Add a capacity_hours column.');
  if (errors.length > 0) return { rows: [], errors };

  const rows: PeopleCsvRow[] = [];
  for (let index = 1; index < lines.length; index += 1) {
    const cells = splitCsvLine(lines[index]!);
    const line = index + 1;
    const name = cells[columns.name]?.trim() ?? '';
    const laborCategory = cells[columns.laborCategory]?.trim() ?? '';
    const rate = Number(cells[columns.rate]);
    const capacityHours = Number(cells[columns.capacityHours]);
    if (!name) {
      errors.push(`Line ${line}: name is empty.`);
      continue;
    }
    if (!laborCategory) {
      errors.push(`Line ${line}: labor category is empty.`);
      continue;
    }
    if (!Number.isFinite(rate) || rate < 0) {
      errors.push(`Line ${line}: rate must be a number of zero or more.`);
      continue;
    }
    if (!Number.isFinite(capacityHours) || capacityHours <= 0) {
      errors.push(`Line ${line}: capacity_hours must be greater than zero.`);
      continue;
    }
    const notes = columns.notes < 0 ? undefined : (cells[columns.notes] ?? '').trim();
    rows.push({
      name,
      laborCategory,
      rate,
      capacityHours,
      line,
      ...(notes !== undefined ? { notes } : {}),
    });
  }
  return { rows, errors };
}

export interface PeopleMergePreview {
  name: string;
  action: 'add' | 'update';
  laborCategory: string;
  rate: number;
  capacityHours: number;
  /** Present when a non-empty notes cell would change the stored note. */
  notesUpdate?: string;
}

export function previewPeopleMerge(program: Program, rows: PeopleCsvRow[]): PeopleMergePreview[] {
  return rows.map((row) => {
    const existing = program.people.find((person) => person.name.trim().toLowerCase() === row.name.trim().toLowerCase());
    const notesUpdate = row.notes && existing?.notes !== row.notes ? row.notes : undefined;
    return {
      name: row.name,
      action: existing ? 'update' : 'add',
      laborCategory: row.laborCategory,
      rate: row.rate,
      capacityHours: row.capacityHours,
      ...(notesUpdate ? { notesUpdate } : {}),
    };
  });
}

export function mergePeopleCsv(program: Program, rows: PeopleCsvRow[]): Program {
  const people = program.people.map((person) => ({ ...person }));
  const categories = program.laborCategories.map((category) => ({ ...category }));
  const byName = new Map(people.map((person) => [person.name.trim().toLowerCase(), person]));
  for (const row of rows) {
    const category = categories.find((item) => item.name.trim().toLowerCase() === row.laborCategory.trim().toLowerCase())
      ?? (() => {
        const created = {
          id: uid('cat'),
          name: row.laborCategory.trim(),
          color: CATEGORY_COLORS[categories.length % CATEGORY_COLORS.length]!,
        };
        categories.push(created);
        return created;
      })();
    const existing = byName.get(row.name.trim().toLowerCase());
    if (existing) {
      existing.laborCategoryId = category.id;
      existing.hourlyRate = row.rate;
      existing.dailyCapacityHours = row.capacityHours;
      existing.weeklyCapacityHours = weeklyCapacityFromDaily(row.capacityHours);
      if (row.notes) existing.notes = row.notes;
      continue;
    }
    const person: Person = {
      id: uid('person'),
      name: row.name.trim(),
      laborCategoryId: category.id,
      hourlyRate: row.rate,
      dailyCapacityHours: row.capacityHours,
      weeklyCapacityHours: weeklyCapacityFromDaily(row.capacityHours),
      ...(row.notes ? { notes: row.notes } : {}),
    };
    people.push(person);
    byName.set(person.name.toLowerCase(), person);
  }
  return { ...program, people, laborCategories: categories };
}

function cell(value: string | number): string {
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

/** Roster CSV. Includes notes. A blank notes cell does not clear notes on import. */
export function peopleRosterCsv(program: Program): string {
  const lines = [['name', 'labor_category', 'rate', 'capacity_hours', 'notes'].join(',')];
  for (const person of program.people) {
    lines.push(
      [
        cell(person.name),
        cell(categoryName(program, person.laborCategoryId)),
        cell(person.hourlyRate ?? 0),
        cell(dailyCapacityHours(person)),
        cell(person.notes ?? ''),
      ].join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}
