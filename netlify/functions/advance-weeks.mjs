// netlify/functions/advance-weeks.mjs
//
// Scheduled function (hourly) that moves each league's current_week forward
// once the current week's games are all final, so commissioners don't have to.
// One step per league per run; never goes backward; skips leagues whose draft
// isn't complete or that have turned scoring.auto_advance_weeks off.
//
// Env vars: CFBD_KEY, SUPABASE_URL, SUPABASE_SERVICE_KEY (same as process-waivers).

import { normalizeScoring } from '../../src/types';
import { postseasonWeek, seasonYearOf } from '../../src/services/postseasonWeeks';
import { decideWeekAdvance } from '../../src/services/weekAdvance';

const SUPABASE_URL = process.env.SUPABASE_URL;
const SERVICE_KEY  = process.env.SUPABASE_SERVICE_KEY;
const CFBD_KEY     = process.env.CFBD_KEY;
const CFBD_BASE    = 'https://api.collegefootballdata.com';

function sbHeaders(extra = {}) {
  return { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json', ...extra };
}
async function sbGet(path) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: sbHeaders() });
  if (!res.ok) throw new Error(`Supabase GET ${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

function currentSeasonYear() {
  const now = new Date();
  return now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
}

async function cfbdGet(path, params) {
  const res = await fetch(`${CFBD_BASE}${path}?${new URLSearchParams(params)}`, {
    headers: { Authorization: `Bearer ${CFBD_KEY}` },
  });
  if (!res.ok) return null; // null = fetch failed (distinct from "no games")
  const data = await res.json();
  return Array.isArray(data) ? data : null;
}

// Same week numbering as the app: regular-season weeks as CFBD gives them
// (August week-1 games are week 0), postseason games bucketed into 16-22.
function weekOf(g, postseason, year) {
  const startDate = g.start_date ?? g.startDate ?? '';
  if (postseason) return postseasonWeek(startDate, seasonYearOf(startDate, year));
  let week = g.week ?? 1;
  if (week === 1 && startDate && new Date(startDate).getMonth() === 7) week = 0;
  return week;
}

export default async () => {
  if (!SUPABASE_URL || !SERVICE_KEY || !CFBD_KEY) {
    return new Response(JSON.stringify({ error: 'Missing env vars' }), { status: 500 });
  }
  const year = currentSeasonYear();
  const [reg, post] = await Promise.all([
    cfbdGet('/games', { year, seasonType: 'regular' }),
    cfbdGet('/games', { year, seasonType: 'postseason' }),
  ]);
  // Never act on a failed feed — an empty result would look like "no games".
  if (reg === null || post === null) {
    return new Response(JSON.stringify({ error: 'CFBD fetch failed; no changes made' }), { status: 502 });
  }

  // team id -> week -> { completed, start_date }
  const byTeam = new Map();
  const add = (teamId, week, g) => {
    if (teamId == null) return;
    const id = String(teamId);
    if (!byTeam.has(id)) byTeam.set(id, {});
    (byTeam.get(id)[week] ??= []).push({
      completed: Boolean(g.completed) || ((g.home_points ?? g.homePoints) != null && (g.away_points ?? g.awayPoints) != null),
      start_date: g.start_date ?? g.startDate ?? null,
    });
  };
  for (const [list, postseason] of [[reg, false], [post, true]]) {
    for (const g of list) {
      const week = weekOf(g, postseason, year);
      add(g.home_id ?? g.homeId, week, g);
      add(g.away_id ?? g.awayId, week, g);
    }
  }

  const leagues = await sbGet('leagues?select=id,current_week,draft_status,scoring');
  const nowMs = Date.now();
  const results = [];

  for (const league of leagues) {
    try {
      if (league.draft_status !== 'complete') continue;
      if (normalizeScoring(league.scoring).auto_advance_weeks === false) continue;

      const [picks, moves] = await Promise.all([
        sbGet(`draft_picks?league_id=eq.${league.id}&select=team_id`),
        sbGet(`free_agency_moves?league_id=eq.${league.id}&select=added_team_id`),
      ]);
      const teamIds = new Set([...picks.map(p => String(p.team_id)), ...moves.map(m => String(m.added_team_id))]);

      const slots = {};
      for (const id of teamIds) {
        for (const [w, list] of Object.entries(byTeam.get(id) ?? {})) (slots[w] ??= []).push(...list);
      }

      const week = league.current_week ?? 0;
      const decision = decideWeekAdvance(week, slots, nowMs);
      if (!decision.advance) { results.push({ league_id: league.id, week, held: decision.reason }); continue; }

      // Compare-and-set on the current week: if a commissioner (or another
      // run) changed it meanwhile, this matches nothing and we leave it alone.
      const res = await fetch(`${SUPABASE_URL}/rest/v1/leagues?id=eq.${league.id}&current_week=eq.${week}`, {
        method: 'PATCH',
        headers: sbHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify({ current_week: week + 1 }),
      });
      if (!res.ok) throw new Error(`PATCH leagues failed: ${res.status} ${await res.text()}`);
      const updated = await res.json();
      if (!Array.isArray(updated) || updated.length === 0) { results.push({ league_id: league.id, week, skipped: 'week changed concurrently' }); continue; }

      await fetch(`${SUPABASE_URL}/rest/v1/week_advance_log`, {
        method: 'POST',
        headers: sbHeaders({ Prefer: 'return=minimal' }),
        body: JSON.stringify({ league_id: league.id, from_week: week, to_week: week + 1, reason: decision.reason }),
      });
      console.log(`[advance-weeks] league ${league.id}: ${week} -> ${week + 1} (${decision.reason})`);
      results.push({ league_id: league.id, advanced: `${week}->${week + 1}`, reason: decision.reason });
    } catch (e) {
      console.error(`[advance-weeks] league ${league.id} failed:`, e);
      results.push({ league_id: league.id, error: String(e) });
    }
  }

  return new Response(JSON.stringify({ ranAt: new Date(nowMs).toISOString(), results }), {
    status: 200, headers: { 'Content-Type': 'application/json' },
  });
};

export const config = { schedule: '30 * * * *' };
