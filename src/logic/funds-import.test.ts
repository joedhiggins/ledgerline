import { describe, expect, it } from 'vitest';
import { sampleProgram } from '../sample';
import { applyFundsImport, parseFundsText, parseMoney, previewFundsImport } from './funds-import';

describe('funds import parser', () => {
  it('tolerates headers, money punctuation, and ignores derived columns', () => {
    const csv = [
      'Task Order, Funded Cost, Funded Fee, Invoiced, Incurred Not Billed, As Of, Balance, Funded/Invoiced %',
      'TO-1847,"$220,000","$22,000","$80,000","$10,000",2026-12-06,"$152,000",33%',
      'to-2201,140000,(500),50000,12000,12/6/2026,,',
      'Missing order,1,2,3,4,2026-12-06,,',
    ].join('\n');
    const parsed = parseFundsText(csv, 'funds.csv');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({ taskOrderKey: 'TO-1847', fundedCost: 220000, asOf: '2026-12-06' });
    expect(parsed.rows[1]).toMatchObject({ fundedFee: -500, asOf: '2026-12-06' });
    expect(parseMoney('($1,250.50)')).toBe(-1250.5);
    const preview = previewFundsImport(sampleProgram, parsed.rows);
    expect(preview.map((row) => row.status)).toEqual(['changed', 'changed', 'unmatched']);
    expect(preview[0]?.label).toContain('TO-1847');
    const next = applyFundsImport(sampleProgram, parsed.rows);
    expect(next.taskOrders.find((item) => item.number === 'TO-2201')?.funds?.fundedFee).toBe(-500);
    expect(next.taskOrders.find((item) => item.number === 'TO-0914')?.funds?.fundedCost).toBe(12000);
  });

  it('reads a JSON array and skips forecast fields', () => {
    const parsed = parseFundsText(JSON.stringify([
      {
        task_order: 'TO-0914',
        funded_cost: '$12,000',
        funded_fee: 1200,
        invoiced: 6000,
        incurred_not_billed: 3000,
        as_of: '2026-12-06',
        forecast: 999999,
        under_overrun: -1,
      },
    ]), 'funds.json');
    expect(parsed.errors).toEqual([]);
    expect(parsed.rows[0]?.fundedCost).toBe(12000);
    expect(previewFundsImport(sampleProgram, parsed.rows)[0]?.status).toBe('unchanged');
  });
});
