import { useMemo, useState, useEffect } from 'react';
import { isCaptainEligibleGame } from '../../services/gameKinds';
import { useNavigate } from 'react-router-dom';
import { Shield, TrendingUp, TrendingDown, Star, Calendar, List, X, MapPin, Tv, Clock, Coins, ChevronDown, UserCheck, Armchair, Lock, Eye } from 'lucide-react';
import type { RosterEntry, CaptainPick, GameData, ScoringSettings, LeagueMember, WeeklyScore, GameResult, SpreadPick, SpreadData, FreeAgencyMove, DraftPick, ScoreCorrection, BenchPick, APRanking } from '../../types';
import { calcWeeklyScore } from '../../services/scoring';
import { rosterAtWeek, isGameKickedOff } from '../../services/roster';
import { formatGameDate } from '../../lib/formatGameDate';
import { useTabCrossfade } from '../../hooks/useCrossfade';
import { useDialog } from '../../hooks/useDialog';
import { useDropdownMenu } from '../../hooks/useDropdownMenu';
import { Tooltip } from '../ui/Tooltip';
import { TeamLogo } from '../ui/TeamLogo';
import { WeatherBadge } from '../ui/WeatherBadge';
import { Avatar } from '../ui/Avatar';
import { TriviaCard } from '../ui/TriviaCard';
import { FadeIn } from '../amicro/fade-in';
import { GameScoreModal } from './GameScoreModal';
import { ALL_WEEKS, REGULAR_SEASON_LAST_WEEK } from '../../services/postseasonWeeks';

interface Props {
  member: LeagueMember;
  roster: RosterEntry[];
  draftPicks: DraftPick[];
  captainPicks: CaptainPick[];
  gameData: GameData;
  rankings: APRanking[];
  scoring: ScoringSettings;
  currentWeek: number;
  weeklyScores: WeeklyScore[];
  isOwner: boolean;
  onSetCaptain?: (week: number, teamId: string) => void;
  captainUsage: Map<string, number>;
  // Spread props
  spreadData: Record<number, SpreadData>;
  spreadPicks: SpreadPick[];
  spreadUsage: Map<string, number>;
  onSetSpread?: (week: number, teamId: string, lockedSpread: number, side?: 'cover' | 'against') => Promise<{ error?: string }>;
  onRemoveSpread?: (week: number, teamId: string) => Promise<{ error?: string }>;
  onRefreshSpreads: (week: number) => Promise<void>;
  freeAgencyMoves: FreeAgencyMove[];
  scoreCorrections: ScoreCorrection[];
  viewUserId: string;
  members: LeagueMember[];
  currentUserId: string;
  // Bench props
  benchPicks: BenchPick[];
  onSwapBench?: (week: number, benchTeamId: string, starterTeamId: string) => Promise<{ error?: string }>;
  onEnsureBenchSeeded?: (week: number, rosterTeamIds: string[]) => Promise<void>;
}

const WEEKS = ALL_WEEKS; // weeks 0–22: regular season, then bowl/playoff weeks

// ── Spread helpers ────────────────────────────────────────────────────────

function formatSpread(spread: number | null | undefined): string {
  if (spread == null) return 'N/A';
  if (spread === 0) return 'EVEN';
  return spread > 0 ? `+${spread}` : `${spread}`;
}

function spreadLabel(spread: number | null | undefined, teamName: string): string {
  if (spread == null) return 'No line';
  if (spread === 0) return "Pick 'em";
  return spread < 0
    ? `${teamName} favored by ${Math.abs(spread)}`
    : `${teamName} underdog by ${spread}`;
}


// ── Schedule Detail Modal ─────────────────────────────────────────────────────

interface ModalProps {
  team: RosterEntry;
  gameData: GameData;
  captainPicks: CaptainPick[];
  userId: string;
  currentWeek: number;
  // Latest published AP poll. The opponents listed below carry their rank
  // as of the week they are played, which is stored per game.
  teamRank: number | null;
  onClose: () => void;
}

const ROSTER_VIEW_ORDER = ['week', 'schedule'] as const;

function ScheduleModal({ team, gameData, captainPicks, userId, currentWeek, teamRank, onClose }: ModalProps) {
  const teamGames = gameData[team.team_id] ?? {};
  const panelRef = useDialog(onClose);

  const weeks = WEEKS.filter(w => teamGames[w]);
  // Season year comes from the schedule itself rather than a hardcoded
  // literal, so this header stays right when next season's data loads.
  const firstDated = weeks.map(w => teamGames[w]?.start_date).find(Boolean);
  const seasonYear = firstDated ? new Date(firstDated).getFullYear() : new Date().getFullYear();
  // Weeks 14–15 excluded: week 14 is conference championship week (most
  // teams simply don't play), and week 15 is dead except Army-Navy — not
  // real "off weeks" in the bye-week sense for most teams.
  const byes  = WEEKS.filter(w => !teamGames[w] && w >= 1 && w <= 13);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-modal-title"
        tabIndex={-1}
        className="relative w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-turf-700 bg-turf-950 shadow-2xl focus:outline-none"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center gap-4 border-b border-turf-800 bg-turf-950 px-6 py-4">
          <TeamLogo src={team.team_logo} alt={team.team_name} fallbackName={team.team_name} size={48} />
          <div className="flex-1 min-w-0">
            <h2 id="schedule-modal-title" className="font-display text-xl font-bold text-white tracking-wide">
              {teamRank ? <span className="text-turf-400">#{teamRank} </span> : ''}{team.team_name}
            </h2>
            <p className="text-sm text-turf-400">{team.team_conference} · {seasonYear} Schedule</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg border border-turf-700 p-1.5 text-turf-400 hover:border-turf-500 hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Games list */}
        <div className="divide-y divide-turf-800/60 px-2 py-2">
          {weeks.length === 0 && (
            <p className="py-8 text-center text-turf-500">No schedule data available yet.</p>
          )}

          {WEEKS.map(w => {
            const game = teamGames[w];
            if (!game) return null;

            const isCaptain = captainPicks.some(p => p.user_id === userId && p.week === w && p.team_id === team.team_id);
            const isCurrent = w === currentWeek;
            const { date, time } = formatGameDate((game as any).start_date, (game as any).start_time_tbd ?? false, false);
            const venue    = (game as any).venue    ?? null;
            const tv       = (game as any).tv       ?? null;
            const isHome   = (game as any).is_home  ?? true;
            const oppLogo  = (game as any).opponent_logo ?? null;

            return (
              <div
                key={w}
                className={`flex items-start gap-4 rounded-xl px-4 py-4 transition-colors ${
                  isCurrent ? 'bg-field-900/20 border border-field-800/40' :
                  isCaptain ? 'bg-amber-950/20' : 'hover:bg-turf-900/40'
                }`}
              >
                {/* Week badge */}
                <div className={`flex-shrink-0 w-12 text-center pt-0.5`}>
                  <div className={`text-xs font-bold uppercase tracking-widest ${isCurrent ? 'text-field-400' : 'text-turf-500'}`}>
                    {w === 0 ? 'Wk0' : `Wk ${w}`}
                  </div>
                  {isCaptain && (
                    <div className="mt-1 text-amber-400 text-xs"><span aria-hidden="true">★ </span>Cap<span className="sr-only">tain</span></div>
                  )}
                </div>

                {/* Opponent logo */}
                <div className="flex-shrink-0 mt-0.5">
                  <TeamLogo src={oppLogo} alt={game.opponent} fallbackName={game.opponent} size={40} />
                </div>

                {/* Main game info */}
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs text-turf-500">{isHome ? 'vs' : 'at'}</span>
                    <span className="font-semibold text-white">
                      {game.opponent_rank ? (
                        <span className="text-turf-400 font-normal">#{game.opponent_rank} </span>
                      ) : null}
                      {game.opponent}
                    </span>
                    {game.result && (
                      <span className={`text-xs font-bold px-1.5 py-0.5 rounded ${
                        game.result === 'W' ? 'bg-field-900/40 text-field-400' : 'bg-red-900/40 text-red-300'
                      }`}>
                        {game.result}
                        {game.home_score != null && game.away_score != null
                          ? ` ${game.home_score}–${game.away_score}` : ''}
                      </span>
                    )}
                  </div>

                  {/* Meta row */}
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-turf-500">
                    <span className="flex items-center gap-1">
                      <Clock className="h-3 w-3 flex-shrink-0" />
                      {date}{time !== 'TBD' ? ` · ${time}` : ''}
                    </span>
                    {venue && (
                      <span className="flex items-center gap-1">
                        <MapPin className="h-3 w-3 flex-shrink-0" />
                        <span className="truncate max-w-48">{venue}</span>
                      </span>
                    )}
                    {tv && (
                      <span className="flex items-center gap-1">
                        <Tv className="h-3 w-3 flex-shrink-0" />
                        {tv}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Bye weeks summary */}
          {byes.length > 0 && (
            <div className="px-4 py-3">
              <p className="text-xs text-turf-500">
                <span className="text-turf-500 font-medium">Bye weeks: </span>
                {byes.map(w => `Wk ${w}`).join(', ')}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Main RosterView ───────────────────────────────────────────────────────────

export function RosterView({
  member, roster, draftPicks, captainPicks, gameData, rankings, scoring,
  currentWeek, weeklyScores, isOwner, onSetCaptain, captainUsage,
  spreadData, spreadPicks, spreadUsage, onSetSpread, onRemoveSpread, onRefreshSpreads,
  freeAgencyMoves, scoreCorrections, viewUserId, members, currentUserId,
  benchPicks, onSwapBench, onEnsureBenchSeeded,
}: Props) {
  const navigate = useNavigate();
  // Current AP poll, keyed by team id. A rostered team's own rank is not
  // stored per week in gameData the way its opponent's is, so this is the
  // latest published poll — the same source the Scoreboard uses. For the
  // current week the two agree; browsing back to an earlier week shows the
  // opponent's rank as of that week and the team's rank as of today.
  const rankByTeamId = useMemo(
    () => new Map(rankings.filter(r => r.team_id).map(r => [r.team_id!, r.rank])),
    [rankings]
  );
  const { active: view, select: selectView, panelClass: viewPanelClass } = useTabCrossfade<'week' | 'schedule'>('week', ROSTER_VIEW_ORDER);
  // Which week the roster page is browsing — defaults to the league's actual
  // current week each time this page is opened, but can be changed freely
  // without affecting league.current_week (used elsewhere for free agency,
  // standings, and stat bonus lock-in).
  const [selectedWeek, setSelectedWeek] = useState(currentWeek);
  const weekMenu = useDropdownMenu();
  // Regular-season weeks always show; postseason weeks only once they exist
  // for one of this roster's teams (or the league has reached them), so the
  // schedule grid and week picker don't carry a run of empty columns.
  const visibleWeeks = useMemo(
    () => WEEKS.filter(w =>
      w <= REGULAR_SEASON_LAST_WEEK
      || w <= currentWeek
      || roster.some(t => gameData[t.team_id]?.[w])),
    [roster, gameData, currentWeek],
  );
  const managerMenu = useDropdownMenu();
  const [modalTeam, setModalTeam] = useState<RosterEntry | null>(null);
  const [spreadError, setSpreadError] = useState<string | null>(null);
  const [spreadsLoading, setSpreadsLoading] = useState(false);
  const [benchError, setBenchError] = useState<string | null>(null);
  // "<week>:<teamId>" of the one bench/spread mutation currently in flight.
  // Its buttons disable while it runs, so a double-tap can't fire the same
  // request twice and the user gets immediate feedback before realtime
  // catches up.
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const runPending = async (key: string, fn: () => Promise<unknown>) => {
    if (pendingKey) return;
    setPendingKey(key);
    try { await fn(); } finally { setPendingKey(null); }
  };
  // A swap is click-source-then-click-target: selecting a team on one side
  // (starter/bench) then a team on the other side within the same week
  // completes the swap. Scoped to a single week — the Full Schedule grid
  // shares this handler across columns, so a click in a different week
  // simply restarts the selection there instead of trying to swap across
  // weeks.
  const [swapSource, setSwapSource] = useState<{ week: number; teamId: string; benched: boolean } | null>(null);
  const [gameScoreModal, setGameScoreModal] = useState<{
    game: GameResult; teamId: string; teamName: string; teamLogo: string;
    week: number; isCaptain: boolean;
  } | null>(null);

  // Roster as it stood during the selected week — accounts for free agency
  // swaps, so browsing to a past week shows the teams actually held that
  // week rather than today's roster.
  const weekRoster = useMemo(
    () => rosterAtWeek(viewUserId, selectedWeek, draftPicks, freeAgencyMoves),
    [viewUserId, selectedWeek, draftPicks, freeAgencyMoves]
  );

  const goToManager = (targetUserId: string) => {
    managerMenu.setOpen(false);
    navigate(targetUserId === currentUserId ? '/roster' : `/roster/${targetUserId}`);
  };

  // Auto-fetch spreads when feature is on and we don't have data for the selected week
  useEffect(() => {
    if (!scoring.spread_enabled) return;
    if (spreadData[selectedWeek] !== undefined) return;
    setSpreadsLoading(true);
    onRefreshSpreads(selectedWeek).finally(() => setSpreadsLoading(false));
  }, [scoring.spread_enabled, selectedWeek]);

  const currentScore = useMemo(
    () => calcWeeklyScore(member.user_id, selectedWeek, weekRoster, captainPicks, gameData, scoring, spreadPicks, freeAgencyMoves, scoreCorrections, benchPicks),
    [member.user_id, selectedWeek, weekRoster, captainPicks, gameData, scoring, spreadPicks, freeAgencyMoves, scoreCorrections, benchPicks]
  );

// A week can hold several captains now, so these ask "is this team a
  // captain" and "how many are set" rather than resolving one team id.
  const myCaptainPicks = useMemo(
    () => captainPicks.filter(p => p.user_id === member.user_id),
    [captainPicks, member.user_id]
  );
  const isCaptainForWeek = (teamId: string, week: number) =>
    myCaptainPicks.some(p => p.week === week && p.team_id === teamId);
  const captainCountForWeek = (week: number) =>
    myCaptainPicks.filter(p => p.week === week).length;

  const captainMax = scoring.captain_max_per_week;
  const captainMin = scoring.captain_min_per_week;
  const captainSeasonCap = scoring.captain_max_per_team_season;
  const weekCaptainCount = captainCountForWeek(selectedWeek);
  // Mirrors the forfeit rule in calcWeeklyScore, including the effective
  // week, so the warning never contradicts what actually gets scored.
  const captainShortfall =
    captainMin > 0 &&
    selectedWeek >= scoring.captain_min_effective_week &&
    weekCaptainCount < captainMin;
  // Advisory only — nothing blocks a season ending with these unused.
  const captainPenaltyOn = scoring.captain_penalty_per_team_enabled || scoring.captain_forfeit_all_enabled;
  const neverCaptained = (scoring.captain_require_all_teams || captainPenaltyOn)
    ? roster.filter(e => !myCaptainPicks.some(p => p.team_id === e.team_id))
    : [];

  const isBenchedForWeek = (teamId: string, week: number) =>
    benchPicks.some(p => p.user_id === member.user_id && p.week === week && p.team_id === teamId);

  // First visit to a week with no bench rows yet — seed a valid lineup so
  // the exact-count invariant holds immediately. Only the roster's owner
  // can write their own bench_picks rows (RLS), so this only fires when
  // they're viewing their own roster.
  useEffect(() => {
    if (!isOwner || !scoring.bench_enabled || !onEnsureBenchSeeded) return;
    onEnsureBenchSeeded(selectedWeek, weekRoster.map(e => e.team_id));
  }, [isOwner, scoring.bench_enabled, selectedWeek, weekRoster, onEnsureBenchSeeded]);

  // Reads swapSource directly rather than inside a functional updater —
  // React runs updater functions twice in StrictMode, which would fire the
  // swap request twice.
  const handleSwapClick = (week: number, teamId: string, benchedFlag: boolean) => {
    if (!onSwapBench || pendingKey) return;
    setBenchError(null);
    const prev = swapSource;
    if (!prev || prev.week !== week || prev.benched === benchedFlag) {
      setSwapSource(prev?.teamId === teamId ? null : { week, teamId, benched: benchedFlag });
      return;
    }
    const benchTeamId   = prev.benched ? prev.teamId : teamId;
    const starterTeamId = prev.benched ? teamId : prev.teamId;
    setSwapSource(null);
    runPending(`${week}:${teamId}`, () =>
      onSwapBench(week, benchTeamId, starterTeamId).then(r => { if (r.error) setBenchError(r.error); })
    );
  };

  // Shared by the Starters/Bench grouped grids (bench enabled) and the flat
  // grid (bench disabled) — factored out so bench grouping doesn't require
  // duplicating this large per-team card body.
  const renderCard = (entry: RosterEntry, benchedFlag: boolean) => {
    const game = gameData[entry.team_id]?.[selectedWeek];
    const isCaptain = isCaptainForWeek(entry.team_id, selectedWeek);
    const weekBreak = currentScore.breakdown.find(b => b.team_id === entry.team_id);
    const captainUses = captainUsage.get(entry.team_id) ?? 0;
    const captainKickedOff = isGameKickedOff((game as any)?.start_date);
    // The commissioner advancing current_week past this one locks it too,
    // independent of the game's own kickoff time — a game with a missing
    // or not-yet-set start_date shouldn't stay editable forever just
    // because CFBD hasn't populated it, once the league has moved on.
    const isPastWeek = selectedWeek < currentWeek;
    const teamRank = rankByTeamId.get(entry.team_id) ?? null;
    const captainAllowedInGame = isCaptainEligibleGame(game);
    const atWeekCaptainCap = !isCaptain && weekCaptainCount >= captainMax;
    const canBeCaptain =
      (captainUses < captainSeasonCap || isCaptain) &&
      !atWeekCaptainCap &&
      !captainKickedOff &&
      !isPastWeek &&
      captainAllowedInGame;
    const oppLogo = (game as any)?.opponent_logo ?? null;
    const isHome  = (game as any)?.is_home  ?? true;
    const gameDateInfo = game ? formatGameDate(game.start_date, game.start_time_tbd, false) : null;
    const benchKickedOff = isGameKickedOff((game as any)?.start_date);
    const benchSelected = swapSource?.week === selectedWeek && swapSource.teamId === entry.team_id;
    const isPending = pendingKey === `${selectedWeek}:${entry.team_id}`;
    const canSwap = isOwner && !!onSwapBench && !benchKickedOff && !isPastWeek && !isPending;
    const openGameModal = () => setGameScoreModal({
      game: game!, teamId: entry.team_id, teamName: entry.team_name, teamLogo: entry.team_logo,
      week: selectedWeek, isCaptain,
    });

    return (
      <div
        key={entry.team_id}
        className={`card relative overflow-hidden p-4 transition-colors ${isCaptain ? 'border-gold-500/50 bg-amber-950/20' : ''}`}
      >
        {/* Oversized, faded team logo watermark */}
        {entry.team_logo && (
          <img
            src={entry.team_logo}
            alt=""
            aria-hidden="true"
            className="pointer-events-none select-none absolute top-1/2 -translate-y-1/2 -right-6 w-40 h-40 object-contain opacity-10"
          />
        )}

        <div className="relative z-10">
        {/* Clickable header — opens schedule modal */}
        <button
          type="button"
          onClick={() => setModalTeam(entry)}
          aria-label={`${entry.team_name} — view full schedule`}
          className="w-full flex items-start gap-3 text-left rounded-lg hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400"
        >
          <TeamLogo src={entry.team_logo} alt="" fallbackName={entry.team_name} size={40} />
          <span className="flex-1 min-w-0 block">
            <span className="flex items-center gap-2">
              <span className="font-medium text-white truncate">
                {teamRank ? <span className="text-turf-400">#{teamRank} </span> : ''}{entry.team_name}
              </span>
              {isCaptain && (
                <span className="badge-gold text-xs">
                  <Star className="w-2.5 h-2.5 fill-current" aria-hidden="true" /> Captain
                </span>
              )}
            </span>
            <span className="text-xs text-turf-500 block">{entry.team_conference}</span>
          </span>
          {weekBreak && weekBreak.points !== 0 && (
            <span className={`font-mono font-bold text-sm flex-shrink-0 ${weekBreak.points > 0 ? 'text-field-400' : 'text-red-300'}`}>
              {weekBreak.points > 0 ? '+' : ''}{weekBreak.points}
            </span>
          )}
        </button>

        {scoring.bench_enabled && (
          <button
            type="button"
            disabled={!canSwap}
            aria-busy={isPending || undefined}
            onClick={() => handleSwapClick(selectedWeek, entry.team_id, benchedFlag)}
            className={`mt-2 w-full flex items-center justify-center gap-1.5 py-1.5 min-h-[32px] rounded-lg text-xs font-medium border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400 ${
              benchSelected
                ? 'border-field-500 bg-field-900/30 text-field-300'
                : benchedFlag
                ? 'border-turf-700 text-turf-400'
                : 'border-field-800/50 bg-field-900/10 text-field-400'
            } ${!canSwap ? 'opacity-50 cursor-not-allowed' : 'hover:border-field-600'}`}
          >
            {benchKickedOff || isPastWeek
              ? <Lock className="w-3 h-3 flex-shrink-0" aria-hidden="true" />
              : benchedFlag
              ? <Armchair className="w-3 h-3 flex-shrink-0" aria-hidden="true" />
              : <UserCheck className="w-3 h-3 flex-shrink-0" aria-hidden="true" />}
            {isPending
              ? 'Swapping…'
              : benchKickedOff
              ? (benchedFlag ? 'Benched — locked' : 'Starting — locked')
              : isPastWeek
              ? (benchedFlag ? 'Benched — week advanced' : 'Starting — week advanced')
              : benchSelected
              ? 'Select the team to swap with'
              : benchedFlag ? 'Benched — select to swap in' : 'Starting — select to bench'}
          </button>
        )}

        {game ? (
          <button
            type="button"
            className="mt-3 w-full text-left group/game rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400"
            onClick={openGameModal}
            aria-label={`View matchup: ${isHome ? 'vs' : 'at'} ${game.opponent}`}
          >
            <span className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-turf-800/60 transition-colors">
              <span className="flex items-center gap-2 min-w-0">
                <TeamLogo src={oppLogo} alt="" fallbackName={game.opponent} size={24} />
                <span className="text-xs text-turf-400 truncate block">
                  {game.result ? (
                    <span className="flex items-center gap-1">
                      {game.result === 'W'
                        ? <TrendingUp className="w-3 h-3 text-field-400 flex-shrink-0" aria-hidden="true" />
                        : <TrendingDown className="w-3 h-3 text-red-300 flex-shrink-0" aria-hidden="true" />
                      }
                      <span className={game.result === 'W' ? 'text-field-300' : 'text-red-300'}>
                        {game.result} {isHome ? 'vs' : 'at'}{' '}
                        {game.opponent_rank ? <span className="text-turf-500">#{game.opponent_rank} </span> : ''}{game.opponent}
                      </span>
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 text-turf-500">
                      {isHome ? 'vs' : 'at'}{' '}
                      {game.opponent_rank ? `#${game.opponent_rank} ` : ''}{game.opponent} — {gameDateInfo!.date}
                      {gameDateInfo!.time !== 'TBD' ? ` · ${gameDateInfo!.time}` : ''}
                    </span>
                  )}
                </span>
              </span>
              <span className="flex items-center gap-2 flex-shrink-0">
                {game.home_score != null && game.away_score != null && (
                  <span className="font-mono text-xs text-turf-500">
                    {game.home_score}–{game.away_score}
                  </span>
                )}
                {/* "matchup" is dropped below sm so the row keeps room for the
                    score and the opponent text on a phone. */}
                <span className="inline-flex items-center gap-1 text-xs text-turf-600 group-hover/game:text-field-400 transition-colors whitespace-nowrap">
                  <Eye className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
                  View<span className="hidden sm:inline">{' matchup'}</span>
                </span>
              </span>
            </span>
          </button>
        ) : (
          <p className="mt-2 text-xs text-turf-500">No game this week</p>
        )}

        {isOwner && onSetCaptain && game && !captainAllowedInGame && (
          <p className="mt-3 pt-3 border-t border-turf-800/60 text-xs text-turf-500 flex items-center gap-1">
            <Star className="w-3 h-3 flex-shrink-0" aria-hidden="true" /> Captains can't be used in conference championships or playoff games
          </p>
        )}

        {isOwner && onSetCaptain && game && captainAllowedInGame && (
          <div className="mt-3 pt-3 border-t border-turf-800/60 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className={`text-xs font-medium flex items-center gap-1 ${isCaptain ? 'text-gold-400' : 'text-turf-300'}`}>
                <Star className="w-3 h-3 flex-shrink-0" aria-hidden="true" /> {isCaptain ? `Captain ×${scoring.captain_multiplier}` : 'Captain'}
              </span>
              <p className="text-xs text-turf-500">
                {captainKickedOff
                  ? (isCaptain ? 'Game started — locked' : 'Game started')
                  : isPastWeek
                  ? (isCaptain ? 'Week advanced — locked' : 'Week advanced')
                  : isCaptain
                  ? `${scoring.captain_multiplier}× points this week`
                  : atWeekCaptainCap
                  ? `${captainMax} captain${captainMax === 1 ? '' : 's'} already set this week`
                  : canBeCaptain
                  ? `${captainSeasonCap - captainUses} use${captainSeasonCap - captainUses === 1 ? '' : 's'} left`
                  : 'Season limit reached'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              onClick={() => onSetCaptain(selectedWeek, entry.team_id)}
              disabled={captainKickedOff || isPastWeek || (!canBeCaptain && !isCaptain)}
              aria-label={`Captain: ${entry.team_name}`}
              aria-checked={isCaptain}
              className={`relative w-10 h-5 rounded-full transition-colors flex-shrink-0 after:absolute after:-inset-2 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-turf-900 focus-visible:ring-field-400 ${
                isCaptain ? 'bg-gold-500' : canBeCaptain ? 'bg-turf-700' : 'bg-turf-800 opacity-50 cursor-not-allowed'
              }`}
            >
              <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-[left] motion-reduce:transition-none ${isCaptain ? 'left-5' : 'left-0.5'}`} />
            </button>
          </div>
        )}

        {/* Spread pick — shown when feature is enabled and team has a game */}
        {scoring.spread_enabled && game && (() => {
          const weekSpread = spreadData[selectedWeek]?.[entry.team_id] ?? null;
          const existingPick = spreadPicks.find(
            p => p.team_id === entry.team_id && p.week === selectedWeek
          );
          const teamSeasonUses = spreadUsage.get(entry.team_id) ?? 0;
          const weekPicks = spreadPicks.filter(p => p.week === selectedWeek);
          const atWeekLimit = !existingPick && weekPicks.length >= scoring.spread_max_per_week;
          const atTeamLimit = !existingPick && teamSeasonUses >= scoring.spread_max_per_team;
          const kickedOff = isGameKickedOff((game as any)?.start_date);
          const stackBlocked = !scoring.spread_allow_captain_stack && isCaptain && !existingPick;
          const canPick = isOwner && !!onSetSpread && !atWeekLimit && !atTeamLimit && !kickedOff && !isPastWeek && !stackBlocked && weekSpread !== null;
          const spreadResult = existingPick?.result ?? null;
          const canRemove = !!existingPick && !spreadResult && !kickedOff && !isPastWeek && isOwner && !!onRemoveSpread;
          // Switching cover↔against on an existing pre-result pick reuses
          // onSetSpread's upsert, so it isn't gated by the week/team caps
          // that only apply to making a brand-new pick.
          const canSwitchSide = !!existingPick && !spreadResult && !kickedOff && !isPastWeek && isOwner && !!onSetSpread;
          const isOn = !!existingPick;
          const toggleDisabled = isOn ? !canRemove : !canPick;
          const pickWon = !spreadResult || spreadResult === 'push'
            ? null
            : (existingPick!.side === 'cover' ? spreadResult === 'covered' : spreadResult === 'missed');

          const pendingKeyHere = `${selectedWeek}:${entry.team_id}`;

          const handleToggle = () => {
            if (toggleDisabled) return;
            runPending(pendingKeyHere, async () => {
              if (isOn) {
                if (onRemoveSpread) await onRemoveSpread(selectedWeek, entry.team_id);
              } else if (onSetSpread && weekSpread !== null) {
                const result = await onSetSpread(selectedWeek, entry.team_id, weekSpread);
                if (result.error) setSpreadError(result.error);
              }
            });
          };

          const handlePickSide = (side: 'cover' | 'against') => {
            runPending(pendingKeyHere, async () => {
              if (existingPick) {
                if (existingPick.side === side) {
                  if (!canRemove || !onRemoveSpread) return;
                  await onRemoveSpread(selectedWeek, entry.team_id);
                } else {
                  if (!canSwitchSide || !onSetSpread || weekSpread === null) return;
                  const result = await onSetSpread(selectedWeek, entry.team_id, weekSpread, side);
                  if (result.error) setSpreadError(result.error);
                }
              } else {
                if (!canPick || !onSetSpread || weekSpread === null) return;
                const result = await onSetSpread(selectedWeek, entry.team_id, weekSpread, side);
                if (result.error) setSpreadError(result.error);
              }
            });
          };

          let subtext: string;
          if (existingPick) {
            if (spreadResult === 'push') subtext = `Push ${formatSpread(existingPick.locked_spread)}`;
            else if (spreadResult === 'covered' || spreadResult === 'missed') {
              subtext = `${pickWon ? '✓ Won' : '✗ Lost'} ${formatSpread(existingPick.locked_spread)}`;
            } else {
              subtext = `Locked ${formatSpread(existingPick.locked_spread)}${
                scoring.spread_allow_against_pick ? ` · ${existingPick.side === 'against' ? 'Against' : 'Cover'}` : ''
              } · ${teamSeasonUses}/${scoring.spread_max_per_team} season`;
            }
          } else if (isPending) {
            subtext = 'Saving…';
          } else if (spreadsLoading && !weekSpread) {
            subtext = 'Loading line…';
          } else if (weekSpread === null) {
            subtext = 'No line yet';
          } else if (kickedOff) {
            subtext = 'Game in progress';
          } else if (isPastWeek) {
            subtext = 'Week advanced';
          } else if (stackBlocked) {
            subtext = 'Captain stack disabled';
          } else if (atTeamLimit) {
            subtext = `Team limit (${scoring.spread_max_per_team}/season)`;
          } else if (atWeekLimit) {
            subtext = `Week limit (${scoring.spread_max_per_week}/week)`;
          } else {
            subtext = `${formatSpread(weekSpread)} (${weekSpread < 0 ? 'favored' : weekSpread > 0 ? 'underdog' : "pick 'em"}) · ${weekPicks.length}/${scoring.spread_max_per_week} this week`;
          }

          const trackColor = spreadResult === 'push' ? 'bg-turf-500'
            : pickWon === true ? 'bg-field-600'
            : pickWon === false ? 'bg-red-600'
            : isOn ? 'bg-blue-600'
            : 'bg-turf-700';
          const labelColor = spreadResult === 'push' ? 'text-turf-300'
            : pickWon === true ? 'text-field-400'
            : pickWon === false ? 'text-red-300'
            : isOn ? 'text-blue-300'
            : 'text-turf-300';

          return (
            <div className="mt-2 pt-2 border-t border-turf-800/60 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <span className={`text-xs font-medium flex items-center gap-1 ${labelColor}`}>
                  <Coins className="w-3 h-3 flex-shrink-0" aria-hidden="true" /> Spread
                </span>
                <p className="text-xs text-turf-500 truncate">{subtext}</p>
              </div>
              {scoring.spread_allow_against_pick ? (
                <div className="flex items-center gap-1 flex-shrink-0" role="group" aria-label={`Spread pick: ${entry.team_name}`}>
                  {(['cover', 'against'] as const).map(side => {
                    const active = existingPick?.side === side;
                    const disabled = isPending || (active ? !canRemove : (existingPick ? !canSwitchSide : !canPick));
                    return (
                      <button
                        key={side}
                        type="button"
                        onClick={() => handlePickSide(side)}
                        disabled={disabled}
                        aria-pressed={active}
                        className={`px-2.5 py-1.5 min-h-[28px] rounded text-xs font-semibold uppercase tracking-wide transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400 ${
                          active
                            ? side === 'cover' ? 'bg-field-600 text-white' : 'bg-blue-600 text-white'
                            : 'bg-turf-800 text-turf-400 hover:text-white'
                        } disabled:opacity-40 disabled:cursor-not-allowed`}
                      >
                        {side === 'cover' ? 'Cover' : 'Against'}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <button
                  type="button"
                  role="switch"
                  onClick={handleToggle}
                  disabled={toggleDisabled || isPending}
                  aria-label={`Spread pick: ${entry.team_name}`}
                  aria-checked={isOn}
                  className={`relative w-10 h-5 rounded-full transition-colors flex-shrink-0 after:absolute after:-inset-2 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-offset-turf-900 focus-visible:ring-field-400 ${trackColor} ${toggleDisabled ? 'opacity-50 cursor-not-allowed' : ''}`}
                >
                  <span className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-[left] motion-reduce:transition-none ${isOn ? 'left-5' : 'left-0.5'}`} />
                </button>
              )}
            </div>
          );
        })()}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* Game Score Breakdown Modal */}
      {gameScoreModal && (
        <GameScoreModal
          game={gameScoreModal.game}
          teamName={gameScoreModal.teamName}
          teamLogo={gameScoreModal.teamLogo}
          teamRank={rankByTeamId.get(gameScoreModal.teamId) ?? null}
          week={gameScoreModal.week}
          isCaptain={gameScoreModal.isCaptain}
          scoring={scoring}
          spreadPick={spreadPicks.find(
            p => p.team_id === gameScoreModal.teamId && p.week === gameScoreModal.week
          ) ?? null}
          onClose={() => setGameScoreModal(null)}
        />
      )}

      {/* Schedule Detail Modal */}
      {modalTeam && (
        <ScheduleModal
          team={modalTeam}
          gameData={gameData}
          captainPicks={captainPicks}
          userId={member.user_id}
          currentWeek={currentWeek}
          teamRank={rankByTeamId.get(modalTeam.team_id) ?? null}
          onClose={() => setModalTeam(null)}
        />
      )}

      <FadeIn className="space-y-5">

        {/* Header */}
        <div className="card p-5 flex items-center justify-between">
          <div className="relative" ref={managerMenu.rootRef}>
            {(() => {
              const identity = (
                <>
                  <Avatar
                    displayName={member.display_name}
                    avatarType={member.avatar_type}
                    avatarValue={member.avatar_value}
                    size={40}
                    bgClassName="bg-field-500"
                    textClassName="text-turf-950"
                  />
                  <span className="text-left block">
                    <span className="flex items-center gap-2">
                      <h2 className="font-display text-2xl tracking-wide text-white group-hover:text-field-400 transition-colors">
                        {member.display_name}
                      </h2>
                      {member.role === 'commissioner' && (
                        <>
                          <Shield className="w-4 h-4 text-field-400 flex-shrink-0" aria-hidden="true" />
                          <span className="sr-only">Commissioner</span>
                        </>
                      )}
                      {members.length > 1 && (
                        <ChevronDown aria-hidden="true" className={`w-4 h-4 text-turf-500 transition-transform motion-reduce:transition-none flex-shrink-0 ${managerMenu.open ? 'rotate-180' : ''}`} />
                      )}
                    </span>
                    <span className="text-turf-500 text-sm block">{roster.length} teams drafted</span>
                  </span>
                </>
              );
              // With a single member there's nothing to switch to — render
              // the identity as static content, not a button that does nothing.
              return members.length > 1 ? (
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={managerMenu.open}
                  aria-label={`Viewing ${member.display_name}'s roster — switch manager`}
                  onClick={() => managerMenu.setOpen(v => !v)}
                  className="flex items-center gap-3 group rounded-lg -m-1 p-1 transition-colors hover:bg-turf-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400"
                >
                  {identity}
                </button>
              ) : (
                <div className="flex items-center gap-3 -m-1 p-1">{identity}</div>
              );
            })()}

            {managerMenu.open && (
              <div
                ref={managerMenu.menuRef}
                role="menu"
                aria-label="Switch manager"
                className="absolute top-full left-0 mt-1 w-72 card shadow-xl shadow-black/40 overflow-hidden animate-slide-up motion-reduce:animate-none z-50 p-1.5 max-h-80 overflow-y-auto"
              >
                {members.map(m => (
                  <button
                    key={m.user_id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={m.user_id === viewUserId}
                    tabIndex={-1}
                    onClick={() => goToManager(m.user_id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-sm transition-colors focus-visible:outline-none focus-visible:bg-turf-800 focus-visible:text-white ${
                      m.user_id === viewUserId
                        ? 'bg-field-900/60 text-field-300'
                        : 'text-turf-300 hover:bg-turf-800 hover:text-white'
                    }`}
                  >
                    <Avatar
                      displayName={m.display_name}
                      avatarType={m.avatar_type}
                      avatarValue={m.avatar_value}
                      size={24}
                    />
                    <span className="flex-1 text-left truncate">{m.display_name}</span>
                    {m.user_id === currentUserId && (
                      <span className="text-xs text-field-500 flex-shrink-0">You</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="text-right">
            <div className="font-mono text-3xl font-bold text-white">{currentScore.points}</div>
            <div className="text-xs text-turf-500">Week {selectedWeek} pts</div>
          </div>
        </div>

        {/* Weekly history strip */}
        {weeklyScores.filter(w => w.points !== 0).length > 0 && (
          <div className="card p-4">
            <p className="text-xs text-turf-500 mb-3 uppercase tracking-wide font-medium">Weekly History</p>
            <div className="flex gap-1.5 flex-wrap">
              {weeklyScores.map(ws => {
                if (!ws.points && ws.week > currentWeek) return null;
                // Chips look tappable, so they are: selecting one browses
                // that week. The portal-penalty detail lives in the
                // accessible name (and title for mouse users), not title alone.
                const detail = ws.fa_points !== 0
                  ? `Week ${ws.week}: ${ws.points} pts (includes ${ws.fa_points} portal penalty)`
                  : `Week ${ws.week}: ${ws.points} pts`;
                return (
                  <button
                    key={ws.week}
                    type="button"
                    onClick={() => { setSelectedWeek(ws.week); selectView('week'); }}
                    aria-label={`${detail} — view week ${ws.week}`}
                    aria-current={ws.week === selectedWeek ? 'true' : undefined}
                    title={detail}
                    className={`flex flex-col items-center justify-center w-11 h-11 rounded-lg text-xs font-mono transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400 ${
                      ws.week === selectedWeek
                        ? 'bg-field-500/20 border border-field-600 text-field-300'
                        : ws.points > 0
                        ? 'bg-turf-800 text-turf-300 hover:bg-turf-700'
                        : ws.points < 0
                        ? 'bg-red-900/30 text-red-300 hover:bg-red-900/50'
                        : 'bg-turf-900 text-turf-500 hover:bg-turf-800'
                    }`}
                  >
                    <span className="text-turf-500 text-xs leading-none">W{ws.week}</span>
                    <span className="font-bold leading-tight">{ws.points}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* View toggle. The week half is split in two: clicking anywhere in
            the half switches to the week view, while only the centered
            "Week N ▾" text/chevron additionally opens the week picker. The
            outer area is a pointer convenience; the inner button is the
            real control, so keyboard users lose nothing. */}
        <div className="relative flex gap-1 bg-turf-900 p-1 rounded-xl border border-turf-800">
          {/* Sliding highlight: each half is (100% - 12px) / 2 wide (4px
              padding either side plus the 4px gap), so the schedule position
              is one pill width plus the gap to the right. */}
          <span
            aria-hidden="true"
            className="absolute top-1 bottom-1 left-1 rounded-lg bg-field-500 transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
            style={{
              width: 'calc((100% - 12px) / 2)',
              transform: view === 'schedule' ? 'translateX(calc(100% + 4px))' : 'translateX(0)',
            }}
          />
          <div
            className={`relative flex-1 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
              view === 'week' ? '' : 'hover:bg-turf-800/60'
            }`}
            ref={weekMenu.rootRef}
            onClick={() => selectView('week')}
          >
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={weekMenu.open}
              aria-controls="roster-panel-week"
              onClick={e => { e.stopPropagation(); selectView('week'); weekMenu.setOpen(v => !v); }}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-field-400 ${
                view === 'week' ? 'text-turf-950 hover:bg-field-400' : 'text-turf-400 hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
              {selectedWeek === 0 ? 'Week 0' : `Week ${selectedWeek}`}
              <ChevronDown aria-hidden="true" className={`w-3.5 h-3.5 transition-transform motion-reduce:transition-none ${weekMenu.open ? 'rotate-180' : ''}`} />
            </button>

            {weekMenu.open && (
              <div
                ref={weekMenu.menuRef}
                role="menu"
                aria-label="Week"
                className="absolute top-full left-1/2 -translate-x-1/2 mt-1 w-40 card shadow-xl shadow-black/40 overflow-hidden animate-slide-up motion-reduce:animate-none z-50 p-1.5 max-h-72 overflow-y-auto"
              >
                {visibleWeeks.map(w => (
                  <button
                    key={w}
                    type="button"
                    role="menuitemradio"
                    aria-checked={w === selectedWeek}
                    tabIndex={-1}
                    onClick={() => { setSelectedWeek(w); selectView('week'); weekMenu.setOpen(false); }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 min-h-[32px] rounded-lg text-sm transition-colors focus-visible:outline-none focus-visible:bg-turf-800 focus-visible:text-white ${
                      w === selectedWeek
                        ? 'bg-field-900/60 text-field-400'
                        : 'text-turf-300 hover:bg-turf-800 hover:text-white'
                    }`}
                  >
                    {w === 0 ? 'Week 0' : `Week ${w}`}
                    {w === currentWeek && <span className="text-xs text-turf-500">now</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            aria-pressed={view === 'schedule'}
            aria-controls="roster-panel-schedule"
            onClick={() => selectView('schedule')}
            className={`relative flex items-center gap-1.5 flex-1 justify-center py-2 rounded-lg text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-field-400 ${
              view === 'schedule' ? 'text-turf-950' : 'text-turf-400 hover:text-white'
            }`}
          >
            <Calendar className="w-3.5 h-3.5" aria-hidden="true" /> Full Schedule
          </button>
        </div>

        {/* ── THIS WEEK VIEW ── */}
        <div id="roster-panel-week" className={`${viewPanelClass('week')} motion-reduce:animate-none`}>
          {(captainMin > 0 || captainMax > 1 || neverCaptained.length > 0) && weekRoster.length > 0 && (
            <div className="card p-4 mb-3 space-y-1.5">
              <p className="text-xs text-turf-300 flex items-center gap-1.5">
                <Star className="w-3 h-3 text-gold-400 flex-shrink-0" aria-hidden="true" />
                {weekCaptainCount} of {captainMax} captain{captainMax === 1 ? '' : 's'} set
                {captainMin > 0 && ` · ${captainMin} required`}
              </p>
              {captainShortfall && (
                <p role="alert" className="text-xs text-red-300">
                  Below the weekly minimum. Unless {captainMin - weekCaptainCount} more
                  {captainMin - weekCaptainCount === 1 ? ' captain is' : ' captains are'} set before kickoff,
                  every captain bonus this week is forfeited.
                </p>
              )}
              {neverCaptained.length > 0 && (
                <p className="text-xs text-turf-500">
                  Not yet captained this season: {neverCaptained.map(e => e.team_name).join(', ')}
                  {captainPenaltyOn && ' — captain every team before the season ends or you’ll be penalized.'}
                </p>
              )}
            </div>
          )}
          {weekRoster.length === 0 ? (
            <div className="card p-12 text-center text-turf-500">
              <p>{roster.length === 0 ? 'No teams drafted yet' : 'No teams rostered that week'}</p>
              {roster.length === 0 && <TriviaCard className="mt-8" />}
            </div>
          ) : scoring.bench_enabled ? (
            <div className="space-y-4">
              <div>
                <p className="text-xs text-turf-500 uppercase tracking-wide font-medium px-1 mb-2">Starters ({scoring.starters_count})</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {weekRoster.filter(e => !isBenchedForWeek(e.team_id, selectedWeek)).map(entry => renderCard(entry, false))}
                </div>
              </div>
              <div>
                <p className="text-xs text-turf-500 uppercase tracking-wide font-medium px-1 mb-2">Bench ({scoring.bench_count})</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {weekRoster.filter(e => isBenchedForWeek(e.team_id, selectedWeek)).map(entry => renderCard(entry, true))}
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {weekRoster.map(entry => renderCard(entry, false))}
            </div>
          )}
        </div>

        {benchError && (
          <div role="alert" className="card p-3 border-red-800/50 bg-red-950/20 text-xs text-red-300 flex items-center justify-between">
            <span>{benchError}</span>
            <button type="button" onClick={() => setBenchError(null)} aria-label="Dismiss" className="text-red-500 hover:text-red-300 ml-2 p-1.5 -m-1.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400">
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* ── FULL SCHEDULE VIEW ── */}
        {scoring.spread_enabled && (
          <div className={`px-1 ${viewPanelClass('schedule')} motion-reduce:animate-none`}>
            <p className="text-xs text-turf-500 flex items-center gap-1.5">
              <Coins className="w-3.5 h-3.5 flex-shrink-0" aria-hidden="true" />
              Spread picks available — select an opponent logo for scoring details, or a team's week cell to pick a spread
            </p>
          </div>
        )}

        {spreadError && (
          <div role="alert" className="card p-3 border-red-800/50 bg-red-950/20 text-xs text-red-300 flex items-center justify-between">
            <span>{spreadError}</span>
            <button type="button" onClick={() => setSpreadError(null)} aria-label="Dismiss" className="text-red-500 hover:text-red-300 ml-2 p-1.5 -m-1.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400">
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div id="roster-panel-schedule" className={`card overflow-hidden ${viewPanelClass('schedule')} motion-reduce:animate-none`}>
            {/* tabIndex so keyboard users can scroll the wide grid */}
            <div className="overflow-x-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-field-400" tabIndex={0} aria-label="Full season schedule, scrolls horizontally">
              <table className="w-full text-xs" aria-label="Full season schedule by team and week">
                <thead>
                  <tr className="border-b border-turf-800">
                    <th scope="col" className="px-4 py-3 text-left text-turf-400 font-medium sticky left-0 bg-turf-900 z-10 min-w-44">
                      Team
                    </th>
                    {visibleWeeks.map(w => (
                      <th
                        key={w}
                        scope="col"
                        className={`px-2 py-3 text-center font-medium min-w-[4.5rem] ${
                          w === currentWeek ? 'text-field-400' : 'text-turf-500'
                        }`}
                      >
                        {w === currentWeek ? (
                          <span className="flex flex-col items-center gap-0.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-field-400 inline-block" aria-hidden="true" />
                            Wk {w}<span className="sr-only"> (current week)</span>
                          </span>
                        ) : `Wk ${w}`}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-turf-800/50">
                  {roster.map(entry => {
                    const captainUses = captainUsage.get(entry.team_id) ?? 0;
                    const rowRank = rankByTeamId.get(entry.team_id) ?? null;
                    return (
                      <tr key={entry.team_id} className="hover:bg-turf-800/20 transition-colors">
                        {/* Team name — sticky left, clickable */}
                        <th scope="row" className="px-4 py-2.5 sticky left-0 bg-turf-900 z-10 border-r border-turf-800 font-normal text-left">
                          <Tooltip content="View full schedule" position="right" width="w-44">
                          <button
                            type="button"
                            className="flex items-center gap-2 text-left w-full group rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400"
                            onClick={() => setModalTeam(entry)}
                            aria-label={`${entry.team_name} — view full schedule`}
                          >
                            <TeamLogo src={entry.team_logo} alt="" fallbackName={entry.team_name} size={24} />
                            <span className="font-medium text-white truncate max-w-28 group-hover:text-field-300 transition-colors">
                              {rowRank ? <span className="text-turf-400">#{rowRank} </span> : ''}{entry.team_name}
                            </span>
                          </button>
                          </Tooltip>
                          <div className="text-turf-500 mt-0.5 pl-8">
                            {captainUses}/{captainSeasonCap} captain uses
                          </div>
                        </th>

                        {/* Week cells */}
                        {visibleWeeks.map(w => {
                          const game     = gameData[entry.team_id]?.[w];
                          const isCap    = isCaptainForWeek(entry.team_id, w);
                          const isPast   = w < currentWeek;
                          const isCurr   = w === currentWeek;
                          const canSetCap = isOwner && onSetCaptain && !isPast
                            && (captainUses < captainSeasonCap || isCap)
                            && (isCap || captainCountForWeek(w) < captainMax);
                          const oppLogo  = (game as any)?.opponent_logo ?? null;
                          const isHome   = (game as any)?.is_home ?? true;

                          let bgColor = '';
                          if (isCap) bgColor = 'bg-amber-900/30';
                          else if (isCurr) bgColor = 'bg-field-900/20';

                          let resultBadge = null;
                          if (game?.result === 'W') {
                            resultBadge = <span className="text-field-400 font-bold text-xs">W</span>;
                          } else if (game?.result === 'L') {
                            resultBadge = <span className="text-red-300 font-bold text-xs">L</span>;
                          }

                          return (
                            <td
                              key={w}
                              className={`px-1 py-2 text-center align-top ${bgColor} ${
                                isCurr ? 'border-x border-field-800/50' : ''
                              }`}
                            >
                              {game ? (
                                <div className="space-y-1 flex flex-col items-center">
                                  {/* Opponent logo — click to open score breakdown */}
                                  <Tooltip
                                    content={`${isHome ? 'vs' : 'at'} ${game.opponent}${game.opponent_rank ? ` (#${game.opponent_rank})` : ''} · Click for scoring details`}
                                    position="bottom"
                                    width="w-44"
                                  >
                                  <button
                                    type="button"
                                    aria-label={`${isHome ? 'vs' : 'at'} ${game.opponent}${game.opponent_rank ? ` (#${game.opponent_rank})` : ''} — week ${w} scoring details`}
                                    className="rounded hover:ring-1 hover:ring-field-500/50 transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400"
                                    onClick={e => {
                                      e.stopPropagation();
                                      const isCaptainThisWeek = isCaptainForWeek(entry.team_id, w);
                                      setGameScoreModal({
                                        game,
                                        teamId: entry.team_id,
                                        teamName: entry.team_name,
                                        teamLogo: entry.team_logo,
                                        week: w,
                                        isCaptain: isCaptainThisWeek,
                                      });
                                    }}
                                  >
                                    <TeamLogo src={oppLogo} alt="" fallbackName={game.opponent} size={28} />
                                  </button>
                                  </Tooltip>

                                  {/* Home/Away indicator + rank */}
                                  <span className="text-turf-500 text-xs leading-none">
                                    {isHome ? 'vs' : '@'}
                                    {game.opponent_rank ? ` #${game.opponent_rank}` : ''}
                                  </span>

                                  {/* Result badge */}
                                  {resultBadge && <div>{resultBadge}</div>}

                                  {/* Score */}
                                  {game.home_score != null && game.away_score != null && (
                                    <div className="text-turf-500 font-mono text-xs">
                                      {game.home_score}–{game.away_score}
                                    </div>
                                  )}

                                  {/* Captain badge — clickable to remove if owner and game not started */}
                                  {isCap && (() => {
                                    const kicked = isGameKickedOff((game as any)?.start_date);
                                    const canRemove = isOwner && onSetCaptain && !kicked && !isPast;
                                    return canRemove ? (
                                      <button
                                        type="button"
                                        onClick={e => { e.stopPropagation(); onSetCaptain!(w, entry.team_id); }}
                                        className="text-amber-400 font-bold text-xs hover:text-red-300 transition-colors border border-amber-900/40 hover:border-red-800 rounded px-1.5 min-h-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400"
                                        title="Remove captain"
                                        aria-label={`Remove captain from ${entry.team_name}, week ${w}`}
                                      >
                                        <span aria-hidden="true">★ ✕</span>
                                      </button>
                                    ) : (
                                      <div className="text-amber-400 font-bold text-xs">
                                        <span aria-hidden="true">★</span><span className="sr-only">Captain</span>
                                      </div>
                                    );
                                  })()}
                                  {canSetCap && !isCap && (
                                    <button
                                      type="button"
                                      onClick={e => { e.stopPropagation(); onSetCaptain!(w, entry.team_id); }}
                                      aria-label={`Set ${entry.team_name} as captain, week ${w}`}
                                      className="text-turf-500 hover:text-gold-400 transition-colors text-xs border border-turf-700 hover:border-gold-600 rounded px-1 py-0.5 min-h-6 w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400"
                                    >
                                      + Cap
                                    </button>
                                  )}
                                  {!canSetCap && !isCap && !isPast && (
                                    <div className="text-turf-700 text-xs">max</div>
                                  )}

                                  {/* Spread pick indicator — clickable to remove if owner and game not started.
                                      When against-picks are allowed, a click on an existing cover pick
                                      switches it to against (reusing the same locked line) before a second
                                      click removes it — cycling cover → against → removed. */}
                                  {scoring.spread_enabled && (() => {
                                    const sp = spreadPicks.find(
                                      p => p.team_id === entry.team_id && p.week === w
                                    );
                                    const weekSpread = spreadData[w]?.[entry.team_id] ?? null;
                                    const kicked = isGameKickedOff((game as any)?.start_date);
                                    const teamUses = spreadUsage.get(entry.team_id) ?? 0;
                                    const weekCount = spreadPicks.filter(p => p.week === w).length;
                                    const stackBlocked = !scoring.spread_allow_captain_stack && isCap;
                                    const canPickSpread = isOwner && onSetSpread && !sp && !kicked
                                      && weekCount < scoring.spread_max_per_week
                                      && teamUses < scoring.spread_max_per_team
                                      && !stackBlocked
                                      && weekSpread !== null;
                                    const canRemoveSpread = isOwner && onRemoveSpread && !!sp
                                      && !sp.result && !kicked && !isPast;
                                    const canSwitchSpreadSide = isOwner && onSetSpread && !!sp
                                      && !sp.result && !kicked && !isPast;
                                    const pickWon = !sp?.result || sp.result === 'push'
                                      ? null
                                      : (sp!.side === 'cover' ? sp!.result === 'covered' : sp!.result === 'missed');
                                    const cellPending = pendingKey === `${w}:${entry.team_id}`;

                                    if (sp) {
                                      const sidePrefix = scoring.spread_allow_against_pick
                                        ? (sp.side === 'against' ? 'A ' : 'C ')
                                        : '';
                                      const resultGlyph = sp.result === 'push' ? '=' : sp.result === null ? '' : pickWon ? '✓' : '✗';
                                      return (
                                        <div className={`text-xs font-mono mt-0.5 flex items-center gap-0.5 ${
                                          sp.result === 'push' ? 'text-turf-400' :
                                          pickWon === true ? 'text-field-400' :
                                          pickWon === false ? 'text-red-300' : 'text-blue-400'
                                        }`}>
                                          {(scoring.spread_allow_against_pick ? canSwitchSpreadSide : canRemoveSpread) ? (() => {
                                            const switching = scoring.spread_allow_against_pick && sp.side === 'cover';
                                            const actionLabel = switching ? 'Switch to against' : 'Remove spread pick';
                                            return (
                                              <button
                                                type="button"
                                                disabled={cellPending}
                                                onClick={e => {
                                                  e.stopPropagation();
                                                  runPending(`${w}:${entry.team_id}`, () =>
                                                    (switching
                                                      ? onSetSpread!(w, entry.team_id, sp.locked_spread, 'against')
                                                      : onRemoveSpread!(w, entry.team_id)
                                                    ).then(r => { if (r.error) setSpreadError(r.error); })
                                                  );
                                                }}
                                                className="hover:text-red-300 transition-colors border border-current/20 hover:border-red-800 rounded px-1 min-h-6 flex items-center gap-0.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400"
                                                title={actionLabel}
                                                aria-label={`${actionLabel}: ${entry.team_name} ${sidePrefix.trim() ? (sp.side === 'against' ? 'against' : 'cover') : ''} ${formatSpread(sp.locked_spread)}, week ${w}`}
                                              >
                                                <Coins className="w-2.5 h-2.5" aria-hidden="true" />{sidePrefix}{formatSpread(sp.locked_spread)}
                                                <span aria-hidden="true">{sp.result === null ? ' ✕' : resultGlyph}</span>
                                              </button>
                                            );
                                          })() : (
                                            <span className="flex items-center gap-0.5">
                                              <Coins className="w-2.5 h-2.5" aria-hidden="true" />{sidePrefix}{formatSpread(sp.locked_spread)}
                                              <span aria-hidden="true">{resultGlyph}</span>
                                              {sp.result && (
                                                <span className="sr-only">
                                                  {sp.result === 'push' ? 'push' : pickWon ? 'won' : 'lost'}
                                                </span>
                                              )}
                                            </span>
                                          )}
                                        </div>
                                      );
                                    }
                                    if (canPickSpread) return (
                                      <button
                                        type="button"
                                        disabled={cellPending}
                                        onClick={e => {
                                          e.stopPropagation();
                                          runPending(`${w}:${entry.team_id}`, () =>
                                            onSetSpread!(w, entry.team_id, weekSpread!).then(r => {
                                              if (r.error) setSpreadError(r.error);
                                            })
                                          );
                                        }}
                                        aria-label={`Pick spread ${formatSpread(weekSpread)} for ${entry.team_name}, week ${w}`}
                                        className="text-blue-600 hover:text-blue-400 text-xs transition-colors mt-0.5 border border-blue-900/40 hover:border-blue-700 rounded px-1 min-h-6 flex items-center gap-0.5 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400"
                                      >
                                        <Coins className="w-2.5 h-2.5" aria-hidden="true" />{formatSpread(weekSpread)}
                                      </button>
                                    );
                                    return null;
                                  })()}

                                  {/* Bench/starter indicator — click-to-select, then click a
                                      team in the same week's opposite group to swap. */}
                                  {scoring.bench_enabled && (() => {
                                    const benchedHere = isBenchedForWeek(entry.team_id, w);
                                    const kicked = isGameKickedOff((game as any)?.start_date);
                                    const selected = swapSource?.week === w && swapSource.teamId === entry.team_id;
                                    const swapPending = pendingKey === `${w}:${entry.team_id}`;
                                    const canInteract = isOwner && !!onSwapBench && !kicked && !isPast && !swapPending;
                                    const stateLabel = benchedHere ? 'Benched' : 'Starting';
                                    return (
                                      <button
                                        type="button"
                                        disabled={!canInteract}
                                        aria-pressed={selected}
                                        onClick={e => { e.stopPropagation(); handleSwapClick(w, entry.team_id, benchedHere); }}
                                        title={stateLabel}
                                        aria-label={`${entry.team_name}, week ${w}: ${stateLabel}${canInteract ? (selected ? ' — selected for swap' : ' — select to swap') : ''}`}
                                        className={`mt-0.5 text-xs font-bold uppercase tracking-wide rounded px-1.5 min-h-6 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-field-400 ${
                                          selected
                                            ? 'border-field-500 text-field-300 bg-field-900/40'
                                            : benchedHere
                                            ? 'border-turf-700 text-turf-500'
                                            : 'border-turf-700 text-field-400'
                                        } ${!canInteract ? 'opacity-40 cursor-not-allowed' : 'hover:border-field-600'}`}
                                      >
                                        {benchedHere ? 'BN' : 'ST'}
                                      </button>
                                    );
                                  })()}
                                </div>
                              ) : (
                                <span className="text-turf-700">—</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Legend */}
            <div className="border-t border-turf-800 px-4 py-3 flex items-center gap-4 text-xs text-turf-500 flex-wrap">
              <span className="flex items-center gap-1"><span className="text-field-400 font-bold">W</span> Win</span>
              <span className="flex items-center gap-1"><span className="text-red-300 font-bold">L</span> Loss</span>
              <span className="flex items-center gap-1"><span className="text-amber-400" aria-hidden="true">★</span> Captain</span>
              {scoring.bench_enabled && (
                <span className="flex items-center gap-1"><span className="text-field-400 font-bold">ST</span>/<span className="text-turf-500 font-bold">BN</span> Starter/Bench — select to swap</span>
              )}
              <span className="flex items-center gap-1"><span className="text-turf-400" aria-hidden="true">—</span> Bye / no game</span>
              <span className="flex items-center gap-1 text-turf-500">
                Select a team name for full schedule details
              </span>
              <span className="text-turf-500 ml-auto">Scroll right<span aria-hidden="true"> →</span></span>
            </div>
        </div>
      </FadeIn>
    </>
  );
}
