// Tests the replay tool itself on simulated matches written in Cricsheet's format, so that a
// clean run on real matches means something.
import { expect, it } from 'vitest';
import { COMETS, createRound, playMatch, TIDES } from '../src/index.ts';
import { replay, type CricsheetMatch } from './cricsheet.ts';

function asCricsheet(seed: number): CricsheetMatch {
  const innings: CricsheetMatch['innings'] = [COMETS, TIDES].map((t) => ({ team: t.name, overs: [] }));
  const { result } = playMatch(createRound(seed, [COMETS, TIDES]), (n, b) => {
    const overs = innings[n - 1]!.overs!;
    if (b.deliveryInOver === 1) overs.push({ over: b.over, deliveries: [] });
    const extras = {
      ...(b.wides && { wides: b.wides }), ...(b.noBalls && { noballs: b.noBalls }),
      ...(b.byes && { byes: b.byes }), ...(b.legByes && { legbyes: b.legByes }),
    };
    overs.at(-1)!.deliveries.push({
      batter: b.striker, non_striker: b.nonStriker, bowler: b.bowler, extras,
      runs: {
        batter: b.runsBat, extras: b.total - b.runsBat, total: b.total,
        ...(b.runsBat === 4 && !b.boundary && { non_boundary: true }),
      },
      ...(b.wicket && { wickets: [{ kind: b.wicket.kind.replace('_', ' '), player_out: b.wicket.playerOut }] }),
    });
  });
  const outcome = result.winner
    ? {
        winner: (result.winner === 'chasing' ? TIDES : COMETS).name,
        by: { [result.by]: result.margin },
      }
    : { result: 'tie' };
  return { info: { dates: ['2026-01-01'], overs: 20, outcome }, innings };
}

it('replays 200 exported matches without a problem', () => {
  for (let seed = 1; seed <= 200; seed++) {
    expect(replay(asCricsheet(seed)), `seed ${seed}`).toMatchObject({ problems: [] });
  }
});

it('notices a wrong striker, wrong runs and a wrong winner', () => {
  const edit = (change: (m: CricsheetMatch) => void) => {
    const match = asCricsheet(1);
    change(match);
    const result = replay(match);
    return 'problems' in result ? result.problems.join('\n') : '';
  };
  const ball = (m: CricsheetMatch) => m.innings[0]!.overs![3]!.deliveries[2]!;
  expect(edit((m) => {
    const d = ball(m);
    [d.batter, d.non_striker] = [d.non_striker, d.batter];
  })).toMatch(/: batters /);
  expect(edit((m) => void (ball(m).runs.total += 1))).toMatch(/runs, ours/);
  expect(edit((m) => void (m.info.outcome.winner = 'Nobody'))).toMatch(/winner/);
});

it('skips what the engine does not support, and says why', () => {
  const match = asCricsheet(1);
  match.innings[0]!.overs![0]!.deliveries[0]!.wickets = [{ kind: 'retired hurt', player_out: 'p11' }];
  expect(replay(match)).toEqual({ skipped: 'retired hurt' });
});
