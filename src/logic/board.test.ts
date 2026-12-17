import { printScale } from './print';
import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { applyFundsEdit, baselineFigures, forecastCost, fundsFigures, percentBand, previousSunday, taskOrderFigures } from './funds';
import { mergePeopleCsv, parsePeopleCsv, peopleRosterCsv, previewPeopleMerge } from './people-csv';
import { presetFromProject, projectFromPreset } from './presets';
import { nextPxPerDay, scrollLeftAfterZoom } from './zoom';

describe('zoom anchor', () => {
  it('keeps the date under the cursor when the day width changes', () => {
    const scrollLeft = scrollLeftAfterZoom({ pxPerDay: 8, nextPxPerDay: 16, viewportX: 80, scrollLeft: 40 });
    expect(scrollLeft).toBe(160);
    expect(nextPxPerDay(8, 100)).toBeLessThan(8);
    expect(nextPxPerDay(8, -100)).toBeGreaterThan(8);
    expect(nextPxPerDay(2.5, 500)).toBe(2.5);
    expect(nextPxPerDay(22, -500)).toBe(22);
  });
});

describe('funds math', () => {
  it('computes balance, percents, forecast, and overrun', () => {
    const figures = fundsFigures({
      fundedCost: 100,
      fundedFee: 10,
      invoiced: 40,
      incurredNotBilled: 20,
      forecast: 80,
    });
    expect(figures.total).toBe(110);
    expect(figures.balance).toBe(50);
    expect(figures.fundedInvoiced).toBeCloseTo(40 / 110);
    expect(figures.fundedExecuted).toBeCloseTo(60 / 110);
    expect(figures.fundedForecasted).toBeCloseTo(140 / 110);
    expect(figures.projected).toBe(-40);
    expect(percentBand(0.84)).toBe('ok');
    expect(percentBand(0.85)).toBe('warn');
    expect(percentBand(1)).toBe('warn');
    expect(percentBand(1.01)).toBe('bad');
    expect(previousSunday('2026-12-09')).toBe('2026-12-06');
    expect(previousSunday('2026-12-06')).toBe('2026-11-29');
  });

  it('seeds at least one fictional task order in overrun', () => {
    const projected = sampleProgram.taskOrders.map((taskOrder) => taskOrderFigures(sampleProgram, taskOrder).projected);
    expect(projected.some((value) => value < 0)).toBe(true);
  });
});

describe('presets', () => {
  it('round-trips offsets, cycles, dependencies, and deliverables', () => {
    const project = sampleProgram.taskOrders[0]!.projects[0]!;
    const preset = presetFromProject(project, 'Ridgeback range support', 'preset-test');
    const again = projectFromPreset(preset, { name: 'Harrow sensor eval', code: 'HSE', start: '2027-03-02' });
    expect(again.tasks).toHaveLength(project.tasks.length);
    expect(again.deliverables).toHaveLength(project.deliverables.length);
    again.tasks.forEach((task, index) => {
      const source = project.tasks[index]!;
      expect(task.name).toBe(source.name);
      expect(task.durationDays).toBe(source.durationDays);
      expect(task.cycle).toBe(source.cycle);
      expect(task.dependencies).toHaveLength(source.dependencies.length);
    });
    const rebuilt = presetFromProject(again, preset.name, preset.id);
    expect(rebuilt.tasks.map((task) => task.offsetDays)).toEqual(preset.tasks.map((task) => task.offsetDays));
    expect(rebuilt.deliverables.map((item) => item.offsetDays)).toEqual(preset.deliverables.map((item) => item.offsetDays));
  });
});

describe('people csv', () => {
  it('accepts loose headers and merges by name', () => {
    const parsed = parsePeopleCsv('Name, Labor Category, Hourly Rate, Capacity Hours\nA. Rivera, Test engineer, 130, 6\nN. Quinn, Planner, 90, 8\n');
    expect(parsed.errors).toEqual([]);
    const next = mergePeopleCsv(sampleProgram, parsed.rows);
    const rivera = next.people.find((person) => person.name === 'A. Rivera');
    const quinn = next.people.find((person) => person.name === 'N. Quinn');
    expect(rivera?.hourlyRate).toBe(130);
    expect(rivera?.dailyCapacityHours).toBe(6);
    expect(quinn?.name).toBe('N. Quinn');
    expect(next.people.filter((person) => person.name === 'A. Rivera')).toHaveLength(1);
  });

  it('accepts burdened_rate as the fully burdened rate column', () => {
    const parsed = parsePeopleCsv('name,labor_category,burdened_rate,capacity_hours\nA. Rivera,Test engineer,130,6\n');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]?.rate).toBe(130);
  });

  it('updates notes only when the column is present and the cell is not empty', () => {
    const rivera = sampleProgram.people.find((person) => person.name === 'A. Rivera');
    expect(rivera?.notes).toBeTruthy();
    const withoutColumn = parsePeopleCsv('name,labor_category,rate,capacity_hours\nA. Rivera,Test engineer,125,8\n');
    expect(withoutColumn.rows[0]?.notes).toBeUndefined();
    expect(mergePeopleCsv(sampleProgram, withoutColumn.rows).people.find((person) => person.name === 'A. Rivera')?.notes).toBe(rivera?.notes);

    const blank = parsePeopleCsv('name,labor_category,rate,capacity_hours,notes\nA. Rivera,Test engineer,125,8,\n');
    expect(blank.rows[0]?.notes).toBe('');
    expect(previewPeopleMerge(sampleProgram, blank.rows)[0]?.notesUpdate).toBeUndefined();
    expect(mergePeopleCsv(sampleProgram, blank.rows).people.find((person) => person.name === 'A. Rivera')?.notes).toBe(rivera?.notes);

    const changed = parsePeopleCsv('name,labor_category,rate,capacity_hours,notes\nA. Rivera,Test engineer,125,8,"Prefers morning flight tests, no travel in March"\nN. Quinn,Planner,90,8,Can support one test event at a time\n');
    expect(changed.errors).toEqual([]);
    const preview = previewPeopleMerge(sampleProgram, changed.rows);
    expect(preview.find((row) => row.name === 'A. Rivera')?.notesUpdate).toBe('Prefers morning flight tests, no travel in March');
    expect(preview.find((row) => row.name === 'N. Quinn')?.notesUpdate).toBe('Can support one test event at a time');
    const next = mergePeopleCsv(sampleProgram, changed.rows);
    expect(next.people.find((person) => person.name === 'A. Rivera')?.notes).toBe('Prefers morning flight tests, no travel in March');
    expect(next.people.find((person) => person.name === 'N. Quinn')?.notes).toBe('Can support one test event at a time');
  });

  it('exports a roster CSV that includes notes', () => {
    const csv = peopleRosterCsv(sampleProgram);
    expect(csv.split('\n')[0]).toBe('name,labor_category,rate,capacity_hours,notes');
    expect(csv).toContain('"Flight-test lead for Falcon Ridge and Kestrel Bay, with no travel in March."');
    const parsed = parsePeopleCsv(csv);
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows.find((row) => row.name === 'C. Brooks')?.notes).toContain('No travel in March');
  });
});

it('fits wide timelines without enlarging narrow ones', () => {
  expect(printScale(2000, 800)).toBe(0.4);
  expect(printScale(500, 800)).toBe(1);
  for (const invalid of [0, NaN, -1, Infinity]) {
    expect(printScale(invalid, 800)).toBe(1);
    expect(printScale(800, invalid)).toBe(1);
  }
});

describe('editable funds baseline', () => {
  const asOf = '2025-01-05';
  const funds = { fundedCost: 100, fundedFee: 10, invoiced: 25, incurredNotBilled: 15, asOf };

  it('excludes fees from remaining and projected funds', () => {
    const order = { ...sampleProgram.taskOrders[0], funds };
    const forecastAfter = forecastCost(sampleProgram, order);
    expect(baselineFigures(sampleProgram, order)).toEqual({
      ceiling: 110, fee: 10, spendable: 100, expended: 40, asOf, forecastAfter,
      remaining: 60, projected: 60 - forecastAfter, pctExpended: 0.4, pctForecast: (40 + forecastAfter) / 100,
    });
    expect(taskOrderFigures(sampleProgram, order).projected).toBe(60 - forecastAfter);
  });

  it('preserves ceiling on fee edits and replaces both expenditure fields on expended edits', () => {
    expect(applyFundsEdit(funds, { fee: 30 }, asOf)).toEqual({ ...funds, fundedFee: 30, fundedCost: 80 });
    expect(applyFundsEdit(funds, { ceiling: 90 }, asOf)).toEqual({ ...funds, fundedCost: 80 });
    expect(applyFundsEdit(funds, { expended: 70, asOf: '2025-02-02' }, asOf))
      .toEqual({ ...funds, invoiced: 70, incurredNotBilled: 0, asOf: '2025-02-02' });
    expect(applyFundsEdit(funds, { ceiling: NaN, fee: Infinity, expended: -Infinity, asOf: '2025-02-30' }, asOf)).toEqual(funds);
  });

  it('supports old orders without funds and initializes the first edit', () => {
    const order = { ...sampleProgram.taskOrders[0], funds: undefined };
    expect(baselineFigures(sampleProgram, order)).toMatchObject({ projected: 0, pctForecast: 0, forecastAfter: 0 });
    expect(applyFundsEdit(undefined, { ceiling: 120 }, asOf))
      .toEqual({ fundedCost: 120, fundedFee: 0, invoiced: 0, incurredNotBilled: 0, asOf });
  });
});
