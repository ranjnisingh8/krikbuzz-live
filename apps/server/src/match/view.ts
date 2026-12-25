// Turns stored rows into the objects of docs/API_CONTRACT.md section 3.
import type { Ball, Score } from '@krikbuzz/contract';
import { COMETS, formatOvers, INNINGS_BALLS, runRate, TIDES } from '@krikbuzz/engine';

const NAMES = new Map([COMETS, TIDES].flatMap((t) => t.players.map((p) => [p.id, p.name])));
export const person = (id: string) => ({ id, name: NAMES.get(id) ?? id });

export function scoreView(
  runs: number, wickets: number, legalBalls: number, target: number | null,
): Score {
  const runsNeeded = target === null ? null : Math.max(0, target - runs);
  const ballsLeft = target === null ? null : INNINGS_BALLS - legalBalls;
  return {
    runs, wickets, legalBalls,
    overs: formatOvers(legalBalls),
    runRate: runRate(runs, legalBalls),
    target, runsNeeded, ballsLeft,
    // With no balls left there is no rate that would win the match.
    requiredRunRate: runsNeeded === null || !ballsLeft ? null : runRate(runsNeeded, ballsLeft),
  };
}

export interface BallRow {
  seq: number;
  match_id: string;
  round_no: number;
  innings_no: number;
  over_no: number;
  target: number | null;
  delivery_no: number;
  ball_in_over: number;
  striker_id: string;
  non_striker_id: string;
  bowler_id: string;
  boundary: 0 | 4 | 6;
  runs_bat: number;
  ex_wide: number;
  ex_noball: number;
  ex_bye: number;
  ex_legbye: number;
  is_legal: boolean;
  is_free_hit: boolean;
  wicket_kind: NonNullable<Ball['wicket']>['kind'] | null;
  player_out_id: string | null;
  fielder_id: string | null;
  score_after: number;
  wickets_after: number;
  legal_after: number;
  created_at: Date;
  text: string;
  source: Ball['commentary']['source'];
}

export const BALL_SELECT = `
  SELECT b.seq, b.match_id, i.round_no, i.innings_no, o.over_no, i.target, b.delivery_no,
    b.ball_in_over, b.striker_id, b.non_striker_id, b.bowler_id, b.boundary, b.runs_bat, b.ex_wide,
    b.ex_noball, b.ex_bye, b.ex_legbye, b.is_legal, b.is_free_hit, b.wicket_kind, b.player_out_id,
    b.fielder_id, b.score_after, b.wickets_after, b.legal_after, b.created_at, c.text, c.source
  FROM balls b
  JOIN innings i ON i.id = b.innings_id
  JOIN overs o ON o.id = b.over_id
  JOIN commentary c ON c.ball_id = b.id`;

export function ballView(r: BallRow): Ball {
  const extras = r.ex_wide + r.ex_noball + r.ex_bye + r.ex_legbye;
  return {
    type: 'ball',
    seq: r.seq,
    matchId: r.match_id,
    round: r.round_no,
    innings: r.innings_no,
    over: r.over_no,
    ballInOver: r.ball_in_over,
    deliveryInOver: r.delivery_no,
    label: `${r.over_no}.${r.ball_in_over}`,
    batter: person(r.striker_id),
    nonStriker: person(r.non_striker_id),
    bowler: person(r.bowler_id),
    runs: { batter: r.runs_bat, extras, total: r.runs_bat + extras },
    extras: { wide: r.ex_wide, noBall: r.ex_noball, bye: r.ex_bye, legBye: r.ex_legbye },
    boundary: r.boundary || null,
    isLegal: r.is_legal,
    isFreeHit: r.is_free_hit,
    wicket: r.wicket_kind && {
      kind: r.wicket_kind,
      playerOut: person(r.player_out_id!),
      fielder: r.fielder_id ? person(r.fielder_id) : null,
      creditedToBowler: r.wicket_kind !== 'run_out',
    },
    score: scoreView(r.score_after, r.wickets_after, r.legal_after, r.target),
    commentary: { text: r.text, source: r.source },
    ts: r.created_at.toISOString(),
  };
}
