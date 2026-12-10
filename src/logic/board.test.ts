import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { fundsFigures, percentBand, previousSunday, taskOrderFigures } from './funds';
import { mergePeopleCsv, parsePeopleCsv } from './people-csv';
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
    expect(figures.projected).toBe(-30);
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
});
