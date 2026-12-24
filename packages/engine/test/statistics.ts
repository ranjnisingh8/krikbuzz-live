import { COMETS, createRound, playMatch, TIDES } from '../src/index.ts';

/** Plays many matches, each side batting first in half, and summarises them. */
export function measure(matches: number, firstSeed = 1) {
  const wins = { battingFirst: 0, chasing: 0, tie: 0, comets: 0 };
  const firstRuns: number[] = [];
  const wickets = [0, 0];
  const phases = [0, 1, 2].map(() => ({ overs: 0, runs: 0, buckets: [0, 0, 0] }));
  let balls = 0;
  for (let i = 0; i < matches; i++) {
    const teams = i % 2 ? ([COMETS, TIDES] as const) : ([TIDES, COMETS] as const);
    let overRuns = 0;
    const { innings, result } = playMatch(createRound(firstSeed + i, teams), (_n, ball) => {
      balls++;
      overRuns = ball.deliveryInOver === 1 ? ball.total : overRuns + ball.total;
      if (!ball.overComplete) return;
      const phase = phases[ball.over < 6 ? 0 : ball.over < 15 ? 1 : 2]!;
      phase.overs++;
      phase.runs += overRuns;
      phase.buckets[overRuns <= 5 ? 0 : overRuns <= 10 ? 1 : 2]!++;
    });
    firstRuns.push(innings[0].runs);
    wickets[0]! += innings[0].wickets;
    wickets[1]! += innings[1].wickets;
    if (result.winner === null) wins.tie++;
    else {
      wins[result.winner === 'chasing' ? 'chasing' : 'battingFirst']++;
      if (teams[result.winner === 'chasing' ? 1 : 0] === COMETS) wins.comets++;
    }
  }
  firstRuns.sort((a, b) => a - b);
  const percent = (n: number) => Math.round((1000 * n) / matches) / 10;
  return {
    firstInningsAverage: firstRuns.reduce((a, b) => a + b, 0) / matches,
    firstInnings10to90: [firstRuns[Math.floor(matches * 0.1)]!, firstRuns[Math.floor(matches * 0.9)]!].join('-'),
    wicketsPerInnings: wickets.map((w) => +(w / matches).toFixed(2)),
    battingFirstWins: percent(wins.battingFirst),
    chasingWins: percent(wins.chasing),
    ties: percent(wins.tie),
    cometsWin: percent(wins.comets),
    ballsPerMatch: balls / matches,
    phases: phases.map((p) => ({
      runsPerOver: +(p.runs / p.overs).toFixed(2),
      buckets: p.buckets.map((b) => Math.round((100 * b) / p.overs)).join('/'),
    })),
  };
}
