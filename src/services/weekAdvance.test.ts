import { describe, it, expect } from 'vitest';
import { decideWeekAdvance, SETTLE_BUFFER_MS } from './weekAdvance';

const T = (iso: string) => new Date(iso).getTime();
const g = (iso: string, completed = true) => ({ start_date: iso, completed });

describe('decideWeekAdvance', () => {
  it('waits while any game is unfinished', () => {
    expect(decideWeekAdvance(5, { 5: [g('2026-10-03T16:00Z'), g('2026-10-03T23:00Z', false)] }, T('2026-10-04T12:00Z')).advance).toBe(false);
  });
  it('waits out the settle buffer, then advances', () => {
    const slots = { 5: [g('2026-10-03T23:00Z')] };
    expect(decideWeekAdvance(5, slots, T('2026-10-03T23:00Z') + SETTLE_BUFFER_MS - 1).advance).toBe(false);
    expect(decideWeekAdvance(5, slots, T('2026-10-03T23:00Z') + SETTLE_BUFFER_MS).advance).toBe(true);
  });
  it('skips an empty week only when the next game is near', () => {
    const slots = { 17: [g('2026-12-19T17:00Z', false)] };
    expect(decideWeekAdvance(16, slots, T('2026-12-16T00:00Z')).advance).toBe(true);
    expect(decideWeekAdvance(16, slots, T('2026-12-01T00:00Z')).advance).toBe(false);
  });
  it('never advances past the last scored week or with no data', () => {
    expect(decideWeekAdvance(22, { 22: [g('2027-01-10T00:00Z')] }, T('2027-02-01T00:00Z')).advance).toBe(false);
    expect(decideWeekAdvance(0, {}, T('2026-06-01T00:00Z')).advance).toBe(false);
  });
});
