import { describe, expect, it } from 'vitest';
import { detailsDraftState } from './details-draft';

const key = (value: unknown) => JSON.stringify(value);

describe('detailsDraftState', () => {
  it('is clean when the form matches what it was synced to', () => {
    const task = { start: '2027-03-01', hours: 40 };
    expect(detailsDraftState(key(task), key(task), key(task))).toEqual({ dirty: false, resync: false });
  });

  it('does not treat a staged or auto-kept drag as unsaved Details edits', () => {
    const synced = { start: '2027-03-01', hours: 40 };
    const dragged = { start: '2027-03-05', hours: 40 };
    // The plan value moved under an untouched form: re-sync, never prompt.
    expect(detailsDraftState(key(synced), key(synced), key(dragged))).toEqual({ dirty: false, resync: true });
    // A second drag right after the first keeps it clean too.
    const again = { start: '2027-03-09', hours: 40 };
    expect(detailsDraftState(key(dragged), key(dragged), key(again))).toEqual({ dirty: false, resync: true });
  });

  it('is dirty only when the user typed a change', () => {
    const synced = { start: '2027-03-01', hours: 40 };
    const typed = { start: '2027-03-01', hours: 48 };
    expect(detailsDraftState(key(typed), key(synced), key(synced))).toEqual({ dirty: true, resync: false });
    // Typed edits are never overwritten by an outside change.
    expect(detailsDraftState(key(typed), key(synced), key({ start: '2027-03-05', hours: 40 }))).toEqual({ dirty: true, resync: false });
  });
});
