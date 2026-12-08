import data from '../data/sample-program.json';
import type { Program } from './types';

export const SAMPLE_PROGRAM_ID = 'program-sentinel-mesa';
export const sampleProgram = data as Program;

export function isSampleProgram(program: Program): boolean {
  return program.id === SAMPLE_PROGRAM_ID;
}
