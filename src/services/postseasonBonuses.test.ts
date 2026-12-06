import { describe, it, expect } from 'vitest';
import { computeAutoBonuses } from './postseasonBonuses';
import { DEFAULT_SCORING, normalizeScoring } from '../types';

const scoring = normalizeScoring({ ...DEFAULT_SCORING });
const members = [{ user_id: 'u1' }, { user_id: 'u2' }] as any;
const draftPicks = [
  { team_id: 'A', team_name: 'Alpha', user_id: 'u1', team_conference: 'SEC', team_logo: '' },
  { team_id: 'B', team_name: 'Bravo', user_id: 'u2', team_conference: 'ACC', team_logo: '' },
] as any;

const g = (week: number, kind: string, result: 'W' | 'L' | null, completed = true) =>
  ({ week, game_kind: kind, result, completed, opponent: 'X', opponent_id: 'x' });

function run(gameData: any, manualBonuses: any[] = []) {
  return computeAutoBonuses({ leagueId: 'L', members, draftPicks, freeAgencyMoves: [], gameData, scoring, manualBonuses });
}
const types = (bs: any[], user?: string) => bs.filter(b => !user || b.user_id === user).map(b => b.type).sort();

describe('computeAutoBonuses', () => {
  it('awards bowl eligibility at six wins and ineligibility below it, once the season is done', () => {
    const wins = (n: number, total = 12) => Object.fromEntries(Array.from({ length: total }, (_, i) => [i + 1, g(i + 1, 'regular', i < n ? 'W' : 'L')]));
    const bonuses = run({ A: wins(6), B: wins(5) });
    expect(types(bonuses, 'u1')).toEqual(['bowl_eligible']);
    expect(types(bonuses, 'u2')).toEqual(['not_bowl_eligible']);
  });

  it('waits until every regular-season game has been played', () => {
    const games: any = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [i + 1, g(i + 1, 'regular', 'W')]));
    games[12] = g(12, 'regular', null, false);
    expect(run({ A: games })).toEqual([]);
  });

  it('awards conference championship appearance and win', () => {
    const lost = run({ A: { 14: g(14, 'conference_championship', 'L') } });
    expect(types(lost).filter(t => t.endsWith('_cc'))).toEqual(['make_cc']);
    const won = run({ A: { 14: g(14, 'conference_championship', 'W') } });
    expect(types(won).filter(t => t.endsWith('_cc'))).toEqual(['make_cc', 'win_cc']);
  });

  it('awards the cumulative CFP ladder and the title', () => {
    const champ = run({ A: { 16: g(16, 'cfp_quarterfinal', 'W'), 18: g(18, 'cfp_semifinal', 'W'), 21: g(21, 'cfp_championship', 'W') } });
    expect(types(champ)).toEqual(['make_cfp', 'make_cfp_final', 'make_cfp_quarterfinal', 'make_cfp_semifinal', 'win_cfp_championship']);
    const firstRoundExit = run({ B: { 16: g(16, 'cfp_first_round', 'L') } });
    expect(types(firstRoundExit)).toEqual(['make_cfp']);
  });

  it('counts only non-CFP bowl wins as win_bowl', () => {
    expect(types(run({ A: { 17: g(17, 'bowl', 'W') } }))).toEqual(['win_bowl']);
    expect(types(run({ A: { 17: g(17, 'bowl', 'L') } }))).toEqual([]);
    expect(types(run({ A: { 17: g(17, 'cfp_first_round', 'W') } }))).not.toContain('win_bowl');
  });

  it('lets a commissioner-entered bonus replace the calculated one', () => {
    const manual = [{ user_id: 'u1', type: 'win_bowl', team_id: 'A' }];
    expect(run({ A: { 17: g(17, 'bowl', 'W') } }, manual)).toEqual([]);
  });

  it('uses the league-configured point values', () => {
    const custom = normalizeScoring({ ...DEFAULT_SCORING, bonus_points: { win_bowl: 7 } as any });
    const out = computeAutoBonuses({ leagueId: 'L', members, draftPicks, freeAgencyMoves: [], gameData: { A: { 17: g(17, 'bowl', 'W') } } as any, scoring: custom, manualBonuses: [] });
    expect(out[0].points).toBe(7);
  });
});

import { isCaptainEligibleGame } from './gameKinds';
import { calcWeeklyScore } from './scoring';

describe('captain eligibility', () => {
  it('blocks conference championships and playoff rounds, allows bowls and regular games', () => {
    for (const k of ['conference_championship', 'cfp_first_round', 'cfp_quarterfinal', 'cfp_semifinal', 'cfp_championship'])
      expect(isCaptainEligibleGame({ game_kind: k as any })).toBe(false);
    for (const k of ['regular', 'bowl']) expect(isCaptainEligibleGame({ game_kind: k as any })).toBe(true);
    expect(isCaptainEligibleGame(undefined)).toBe(true);
  });
  it('scores a captain pick on a conference championship at 1x', () => {
    const mk = (kind: string) => ({ A: { 14: { ...g(14, kind, 'W'), team_score: 30, opponent_score: 10, is_home: true } } }) as any;
    const score = (kind: string) => calcWeeklyScore('u1', 14, [{ team_id: 'A', team_name: 'Alpha' }] as any,
      [{ user_id: 'u1', team_id: 'A', week: 14, locked_multiplier: 2 }] as any, mk(kind), scoring);
    const normal = score("regular").points, cc = score("conference_championship");
    expect(cc.breakdown[0].is_captain).toBe(false);
    expect(normal).toBeGreaterThan(cc.points);
  });
});

import { calcStatRankingBonuses } from './scoring';
import { isRegularSeasonComplete } from './postseasonWeeks';

describe('stat bonuses', () => {
  const rosters = new Map([['u1', [{ team_id: 'A', team_name: 'Alpha' }]], ['u2', [{ team_id: 'B', team_name: 'Bravo' }]]]) as any;
  const stats = new Map([['A', { qbr: 90 }], ['B', { qbr: 40 }]]) as any;
  const s = normalizeScoring({ ...DEFAULT_SCORING, stat_bonus_enabled: true } as any);
  it('lets a manual stat bonus replace the calculated one', () => {
    const auto = calcStatRankingBonuses(rosters, stats, false, s, 15);
    const hadQbr = auto.get('u1')!.some(b => b.stat === 'qbr');
    expect(hadQbr).toBe(true);
    const manual = [{ user_id: 'u1', type: 'top3_qbr', team_id: 'A' }] as any;
    const withManual = calcStatRankingBonuses(rosters, stats, false, s, 15, manual);
    expect(withManual.get('u1')!.some(b => b.stat === 'qbr' && b.side === 'top')).toBe(false);
    expect(withManual.get('u2')!.length).toBe(auto.get('u2')!.length);
  });
  it('detects a finished regular season', () => {
    const done: any = { A: { 1: { completed: true }, 15: { completed: true }, 17: { completed: false } } };
    expect(isRegularSeasonComplete(done, ['A'])).toBe(true);
    expect(isRegularSeasonComplete({ A: { 1: { completed: true }, 2: { completed: false } } } as any, ['A'])).toBe(false);
    expect(isRegularSeasonComplete({}, ['A'])).toBe(false);
  });
});

import { buildLeaderboard } from './scoring';

describe('leaderboard bonus breakdown', () => {
  it('exposes each manager\'s individual bonuses alongside the total', () => {
    const bonuses = [
      { id: 'a', user_id: 'u1', type: 'win_cc', team_id: 'A', team_name: 'Alpha', points: 10, awarded_by: 'auto' },
      { id: 'b', user_id: 'u1', type: 'fulmer_cup', team_id: 'A', team_name: 'Alpha', points: -2, awarded_by: 'x' },
      { id: 'c', user_id: 'u2', type: 'win_bowl', team_id: 'B', team_name: 'Bravo', points: 5, awarded_by: 'auto' },
    ] as any;
    const board = buildLeaderboard(members, draftPicks, [], {}, scoring, bonuses, new Map(), true);
    const u1 = board.find(e => e.user_id === 'u1')!;
    expect(u1.bonuses.map(b => b.id)).toEqual(['a', 'b']);
    expect(u1.bonus_points).toBe(8);
    expect(board.find(e => e.user_id === 'u2')!.bonuses).toHaveLength(1);
  });
});

describe('season-end captain penalties', () => {
  const picks = [
    { team_id: 'A', team_name: 'Alpha', user_id: 'u1', team_conference: 'SEC', team_logo: '' },
    { team_id: 'C', team_name: 'Charlie', user_id: 'u1', team_conference: 'SEC', team_logo: '' },
    { team_id: 'B', team_name: 'Bravo', user_id: 'u2', team_conference: 'ACC', team_logo: '' },
  ] as any;
  const win = { week: 3, result: 'W', completed: true, opponent: 'X', opponent_id: 'x', opponent_rank: null, is_g6_opponent: false };
  const gameData: any = { A: { 3: win }, C: {}, B: {} };
  const captains = [{ user_id: 'u1', team_id: 'A', week: 3, locked_multiplier: 2 }] as any;
  const run = (over: any, apply = true) => buildLeaderboard(
    members, picks, captains, gameData, normalizeScoring({ ...DEFAULT_SCORING, ...over }), [], new Map(), true,
    [], [], [], 15, 22, [], apply,
  );

  it('does nothing until the season-end rules apply, or when both are off', () => {
    expect(run({ captain_penalty_per_team_enabled: true }, false).find(e => e.user_id === 'u1')!.captain_penalties).toEqual([]);
    expect(run({}).find(e => e.user_id === 'u1')!.captain_penalties).toEqual([]);
  });
  it('deducts the configured points for each never-captained team', () => {
    const base = run({}).find(e => e.user_id === 'u1')!.total_points;
    const e = run({ captain_penalty_per_team_enabled: true, captain_penalty_per_team_points: 3 }).find(x => x.user_id === 'u1')!;
    expect(e.captain_penalties.map(p => [p.team_name, p.points])).toEqual([['Charlie', -3]]);
    expect(e.total_points).toBe(base - 3);
  });
  it('removes every captain bonus when any team went uncaptained', () => {
    const base = run({}).find(e => e.user_id === 'u1')!;
    const e = run({ captain_forfeit_all_enabled: true }).find(x => x.user_id === 'u1')!;
    // A win scores 1 normally, 2 captained, so the captain bonus is 1.
    expect(e.captain_penalty_points).toBe(-1);
    expect(e.total_points).toBe(base.total_points - 1);
  });
  it('spares a manager who captained every team', () => {
    const all = [...captains, { user_id: 'u1', team_id: 'C', week: 4, locked_multiplier: 2 }] as any;
    const e = buildLeaderboard(members, picks, all, gameData, normalizeScoring({ ...DEFAULT_SCORING, captain_penalty_per_team_enabled: true, captain_forfeit_all_enabled: true }), [], new Map(), true, [], [], [], 15, 22, [], true)
      .find(x => x.user_id === 'u1')!;
    expect(e.captain_penalties).toEqual([]);
  });
});
