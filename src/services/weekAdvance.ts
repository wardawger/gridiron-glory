import { LAST_SCORED_WEEK } from './postseasonWeeks';

// Decides whether a league's current week should move forward. Pure so it can
// be tested; the scheduled function supplies the data and does the write.
//
// A week is finished once every game in it (across every team the league has
// rostered) is final and a buffer has passed since the last kickoff, which
// leaves room for late score corrections. A week none of the league's teams
// play in (e.g. postseason weeks for eliminated teams) is skipped once the
// next scheduled game is close.

export interface SlotGame { completed: boolean; start_date: string | null }
export type SlotsByWeek = Record<number, SlotGame[]>;

const HOUR = 60 * 60 * 1000;
export const SETTLE_BUFFER_MS = 6 * HOUR;
export const EMPTY_WEEK_LOOKAHEAD_MS = 4 * 24 * HOUR;

export interface AdvanceDecision { advance: boolean; reason: string }

export function decideWeekAdvance(currentWeek: number, slots: SlotsByWeek, nowMs: number): AdvanceDecision {
  if (currentWeek >= LAST_SCORED_WEEK) return { advance: false, reason: 'last scored week' };

  const games = slots[currentWeek] ?? [];
  if (games.length > 0) {
    if (games.some(g => !g.completed)) return { advance: false, reason: 'games still pending' };
    const lastKickoff = Math.max(...games.map(g => (g.start_date ? new Date(g.start_date).getTime() : 0)));
    if (nowMs < lastKickoff + SETTLE_BUFFER_MS) return { advance: false, reason: 'settling after last game' };
    return { advance: true, reason: `week ${currentWeek} games all final` };
  }

  // Nothing scheduled this week: move on only when the next game is near.
  let nextStart = Infinity;
  for (const [w, list] of Object.entries(slots)) {
    if (Number(w) <= currentWeek) continue;
    for (const g of list) {
      const t = g.start_date ? new Date(g.start_date).getTime() : NaN;
      if (!Number.isNaN(t) && t < nextStart) nextStart = t;
    }
  }
  if (nextStart !== Infinity && nextStart - nowMs <= EMPTY_WEEK_LOOKAHEAD_MS) {
    return { advance: true, reason: `no games in week ${currentWeek}; next game is near` };
  }
  return { advance: false, reason: 'no games and next game is not near' };
}
