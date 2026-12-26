import type { Ball } from '@krikbuzz/contract';
import { battingFigures, bowlingFigures } from '@krikbuzz/contract/figures';
import { useMemo, useState } from 'react';
import { battingTeam, dismissal, plural, shortName, surname } from './cricket.ts';
import { inningsOver } from './live.ts';
import { useInnings, useLive } from './match.ts';
import { teamColour } from './Score.tsx';

export function Card() {
  const match = useLive((s) => s.match);
  const current = useLive((s) => s.balls.at(-1)?.innings ?? 1);
  const caughtUp = useLive((s) => s.caughtUp);
  const [picked, setPicked] = useState<number | null>(null);
  const no = picked !== null && picked <= current ? picked : current;
  const balls = useInnings(no);
  const first = useInnings(1);
  if (!match || (!balls.length && !caughtUp)) return <div className="skeleton feed" aria-busy="true" />;
  if (!balls.length) return <div className="panel empty"><h2>Scorecard</h2><p>Fills in from the first ball.</p></div>;
  const teamOne = battingTeam(first[0]!);
  const teams = [teamOne, match.teams.find((t) => t.id !== teamOne)!.id];
  return (
    <div className="panel card" style={teamColour(teams[no - 1]!)}>
      <h2>Scorecard</h2>
      <div className="switch" role="group" aria-label="Innings">
        {teams.map((id, i) => (
          <button key={id} aria-pressed={no === i + 1} disabled={i + 1 > current} onClick={() => setPicked(i + 1 === current ? null : i + 1)}>
            {shortName(id)}{i + 1 > current && <span className="sr"> (yet to bat)</span>}
          </button>
        ))}
      </div>
      <Innings balls={balls} />
    </div>
  );
}

const extrasText = (e: { wide: number; noBall: number; bye: number; legBye: number }) =>
  [[e.wide, 'wide'], [e.noBall, 'no-ball'], [e.bye, 'bye'], [e.legBye, 'leg-bye']]
    .filter(([n]) => n).map(([n, name]) => plural(n as number, name as string)).join(', ');

function Innings({ balls }: { balls: Ball[] }) {
  const { batters, bowlers, overs, falls, extras } = useMemo(() => {
    const overs: { runs: number; wickets: number }[] = [];
    const extras = { wide: 0, noBall: 0, bye: 0, legBye: 0 };
    for (const b of balls) {
      const over = (overs[b.over] ??= { runs: 0, wickets: 0 });
      over.runs += b.runs.total;
      if (b.wicket) over.wickets++;
      for (const kind of Object.keys(extras) as (keyof typeof extras)[]) extras[kind] += b.extras[kind];
    }
    return { batters: battingFigures(balls), bowlers: bowlingFigures(balls), overs, extras, falls: balls.filter((b) => b.wicket) };
  }, [balls]);
  const last = balls.at(-1)!;
  const { score } = last;
  const total = Object.values(extras).reduce((a, b) => a + b, 0);
  const done = inningsOver(last);
  const most = Math.max(...overs.map((o) => o.runs), 12);
  return (
    <>
      <table>
        <caption className="sr">Batting</caption>
        <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
        <tbody>
          {batters.map((b) => (
            <tr key={b.id} className={!b.out && !done ? 'in' : ''}>
              <th scope="row">{b.name}<small>{b.out ? dismissal(b.out) : done ? 'not out' : 'batting'}</small></th>
              <td><strong>{b.runs}</strong></td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td>
              <td>{b.balls ? ((100 * b.runs) / b.balls).toFixed(0) : '–'}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><th scope="row">Extras<small>{extrasText(extras)}</small></th><td><strong>{total}</strong></td><td colSpan={4} /></tr>
          <tr><th scope="row">Total<small>{score.overs} overs, {score.runRate.toFixed(2)} an over</small></th><td colSpan={5}><strong>{score.runs}/{score.wickets}</strong></td></tr>
        </tfoot>
      </table>
      <table>
        <caption className="sr">Bowling</caption>
        <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
        <tbody>
          {bowlers.map((b) => (
            <tr key={b.id}>
              <th scope="row">{b.name}</th><td>{Math.floor(b.legalBalls / 6)}.{b.legalBalls % 6}</td><td>{b.runs}</td><td><strong>{b.wickets}</strong></td>
              <td>{b.legalBalls ? ((6 * b.runs) / b.legalBalls).toFixed(1) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Runs per over</h3>
      <ol className="bars" aria-label="Runs per over">
        {Array.from({ length: 20 }, (_, i) => {
          const o = overs[i];
          return (
            <li key={i} title={o ? `Over ${i + 1}: ${plural(o.runs, 'run')}${o.wickets ? `, ${plural(o.wickets, 'wicket')}` : ''}` : undefined}>
              <span className="sr">{o ? `Over ${i + 1}: ${plural(o.runs, 'run')}, ${plural(o.wickets, 'wicket')}` : `Over ${i + 1}: not bowled`}</span>
              <span className="wickets" aria-hidden="true">{o && Array.from({ length: o.wickets }, (_, w) => <i key={w} />)}</span>
              <b aria-hidden="true" style={{ height: `${o ? Math.max(2, (100 * o.runs) / most) : 0}%` }} />
              <small aria-hidden="true">{(i + 1) % 5 === 0 || i === 0 ? i + 1 : ''}</small>
            </li>
          );
        })}
      </ol>
      <h3>Fall of wickets</h3>
      <p className="falls">
        {falls.length ? falls.map((b) => `${b.score.runs}/${b.score.wickets} ${surname(b.wicket!.playerOut.name)} (${b.label})`).join(', ') : 'No wicket has fallen yet.'}
      </p>
    </>
  );
}
