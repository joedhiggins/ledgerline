import { expect, it } from 'vitest';
import { hourVariance } from './format';

it('distinguishes excess funded hours from remaining ceiling', () => {
  const planned = 320;
  expect(hourVariance(planned, 200, 'funding')).toBe('Over funding by 120 h');
  expect(hourVariance(planned, 360, 'ceiling')).toBe('Under ceiling by 40 h');
  expect(hourVariance(planned, 320, 'ceiling')).toBe('At ceiling (0 h)');
});
