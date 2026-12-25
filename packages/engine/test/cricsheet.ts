// Proof 3 of SCORING_RULES section 4: replays real T20 matches from Cricsheet's JSON.
//
// Every ball goes through the engine. Before each one, our striker and non-striker must be the
// recorded ones; after each one, so must the runs, and at the end the totals and the result.
// Matches with events the engine does not support are skipped and counted, never guessed.
import {
  applyBall, IllegalBall, matchResult, setBowler, startInnings,
  type BallInput, type End, type InningsState, type WicketKind,
} from '../src/rules.ts';

interface Delivery {
  batter: string;
  bowler: string;
  non_striker: string;
  runs: { batter: number; extras: number; total: number; non_boundary?: boolean };
  extras?: Partial<Record<'wides' | 'noballs' | 'byes' | 'legbyes' | 'penalty', number>>;
  wickets?: { kind: string; player_out: string }[];
}
interface Innings {
  team: string;
  overs?: { over: number; deliveries: Delivery[] }[];
  target?: { overs?: number; runs?: number };
  [flag: string]: unknown;
}
export interface CricsheetMatch {
  info: {
    dates: string[];
    balls_per_over?: number;
    overs?: number;
    outcome: { winner?: string; result?: string; method?: string; by?: { runs?: number; wickets?: number } };
  };
  innings: Innings[];
}

export type Replay =
  | { skipped: string }
  | { balls: number; strikersChecked: number; runOuts: number; problems: string[] };

const KINDS: Record<string, WicketKind> = {
  bowled: 'bowled', caught: 'caught', 'caught and bowled': 'caught', lbw: 'lbw',
  stumped: 'stumped', 'hit wicket': 'hit_wicket', 'run out': 'run_out',
};
/** From this date a new batter always takes strike after a catch, even if they had crossed. */
const NEW_CATCH_RULE = '2022-10-01';

function unsupported({ info, innings }: CricsheetMatch): string | null {
  if (info.overs !== 20 || (info.balls_per_over ?? 6) !== 6) return 'not 20 six-ball overs';
  if (info.dates[0]! < NEW_CATCH_RULE) return 'played under the old catch rule';
  if (info.outcome.method) return `result by ${info.outcome.method}`;
  if (info.outcome.result && info.outcome.result !== 'tie') return info.outcome.result;
  const main = innings.filter((i) => !i.super_over);
  if (main.length !== 2) return 'not two innings';
  for (const i of main) {
    for (const flag of ['miscounted_overs', 'penalty_runs', 'absent_hurt', 'declared', 'forfeited']) {
      if (i[flag]) return flag.replace('_', ' ');
    }
    if ((i.target?.overs ?? 20) !== 20) return 'reduced target';
    for (const { deliveries } of i.overs ?? []) {
      if (new Set(deliveries.map((d) => d.bowler)).size > 1) return 'bowler replaced during an over';
      for (const { runs, extras = {}, wickets = [] } of deliveries) {
        if (extras.penalty) return 'penalty runs';
        if ((extras.noballs ?? 0) > 1) return 'no-ball worth more than 1';
        if (runs.batter === 5 || runs.batter > 6 || (runs.batter === 6 && runs.non_boundary)) return 'overthrows';
        if ((extras.byes ?? 0) > 4 || (extras.legbyes ?? 0) > 4 || (extras.wides ?? 0) > 5) return 'overthrows';
        if (wickets.length > 1) return 'two wickets on one ball';
        if (wickets[0] && !KINDS[wickets[0].kind]) return wickets[0].kind;
        if (wickets[0]?.kind === 'hit wicket' && extras.wides) return 'hit wicket off a wide';
      }
    }
  }
  return null;
}

function toInput(d: Delivery, endBroken: End | null): BallInput {
  const { wides = 0, noballs = 0, byes = 0, legbyes = 0 } = d.extras ?? {};
  const wicket = d.wickets?.[0];
  const kind = wicket && KINDS[wicket.kind]!;
  const ran = d.runs.batter || byes || legbyes || Math.max(0, wides - 1);
  // A wide is recorded only as a total: 5 wides is taken to be the penalty and a boundary.
  const boundary =
    ran === 6 || (ran === 4 && !d.runs.non_boundary && kind !== 'run_out') ? (ran as 4 | 6) : 0;
  return {
    delivery: wides ? 'wide' : noballs ? 'noball' : 'legal',
    contact:
      legbyes || kind === 'lbw' ? 'body' : d.runs.batter || kind === 'caught' ? 'bat' : 'none',
    runsRun: boundary ? 0 : ran,
    boundary,
    dismissal: kind
      ? {
          kind,
          playerOut: wicket.player_out === d.batter ? 'striker' : 'nonStriker',
          // Not every fielder is recorded, and the score does not depend on it.
          fielder: kind === 'caught' || kind === 'stumped' ? 'fielder' : null,
          endBroken: kind === 'run_out' ? endBroken : null,
        }
      : null,
  };
}

export function replay(match: CricsheetMatch): Replay {
  const reason = unsupported(match);
  if (reason) return { skipped: reason };

  const problems: string[] = [];
  let balls = 0;
  let strikersChecked = 0;
  let runOuts = 0;
  const played: InningsState[] = [];
  const main = match.innings.filter((i) => !i.super_over);

  main.forEach((innings, index) => {
    const deliveries = (innings.overs ?? []).flatMap((o) => o.deliveries);
    const order = [...new Set(deliveries.flatMap((d) => [d.batter, d.non_striker]))];
    while (order.length < 11) order.push(`did not bat ${order.length}`);
    let state = startInnings(order, index === 0 ? null : played[0]!.runs + 1);
    if (index && innings.target?.runs !== undefined && innings.target.runs !== state.target) {
      problems.push(`target ${innings.target.runs}, ours ${state.target}`);
    }
    let deduced = false; // the previous ball's run-out end was worked out from this ball

    deliveries.forEach((d, n) => {
      const where = `innings ${index + 1}, ball ${n + 1} (${state.legalBalls} legal)`;
      if (state.end) return void problems.push(`${where}: our innings had already ended`);
      if (state.striker !== d.batter || state.nonStriker !== d.non_striker) {
        problems.push(
          `${where}: batters ${d.batter} and ${d.non_striker}, ours ${state.striker} and ${state.nonStriker}`,
        );
        // Carry on from the recorded batters. If one was replaced without a recorded reason,
        // the batting order must move on too, or every later wicket would look wrong.
        const latest = Math.max(order.indexOf(d.batter), order.indexOf(d.non_striker));
        state = {
          ...state, striker: d.batter, nonStriker: d.non_striker,
          nextBatter: Math.max(state.nextBatter, latest + 1),
        };
      } else if (!deduced) strikersChecked++;
      deduced = false;
      balls++;

      try {
        if (state.bowler === null) state = setBowler(state, d.bowler);
        let next = applyBall(state, toInput(d, 'striker'));
        const following = deliveries[n + 1];
        if (next.result.wicket?.kind === 'run_out') {
          runOuts++;
          deduced = true;
          if (following && next.state.striker !== following.batter) {
            next = applyBall(state, toInput(d, 'bowler'));
          }
        }
        if (next.result.total !== d.runs.total || next.result.runsBat !== d.runs.batter) {
          problems.push(`${where}: ${d.runs.total} runs, ours ${next.result.total}`);
        }
        state = next.state;
      } catch (error) {
        if (!(error instanceof IllegalBall)) throw error;
        problems.push(`${where}: engine refused: ${error.message}`);
      }
    });

    const total = deliveries.reduce((sum, d) => sum + d.runs.total, 0);
    const wickets = deliveries.filter((d) => d.wickets?.length).length;
    if (state.runs !== total || state.wickets !== wickets) {
      problems.push(`innings ${index + 1}: ${total}/${wickets}, ours ${state.runs}/${state.wickets}`);
    }
    if (!state.end) problems.push(`innings ${index + 1}: ours had not ended`);
    played.push(state);
  });

  const second = played[1]!;
  if (second.end) {
    const ours = matchResult(second);
    const { winner, by } = match.info.outcome;
    const team = ours.winner && main[ours.winner === 'chasing' ? 1 : 0]!.team;
    if (team !== (winner ?? null)) problems.push(`winner ${winner}, ours ${team}`);
    else if (ours.winner && by?.[ours.by] !== ours.margin) {
      problems.push(`margin ${JSON.stringify(by)}, ours ${ours.margin} ${ours.by}`);
    }
  }
  return { balls, strikersChecked, runOuts, problems };
}
