import type { CSSProperties } from 'react';
import { ballsToNextOver, battingTeam, mark, result, shortName, situation } from './cricket.ts';
import { inningsOver } from './live.ts';
import { settings, useLive } from './match.ts';
import { useStore } from './store.ts';

export const teamColour = (id: string) => ({ '--team': `var(--${id.toLowerCase()})` }) as CSSProperties;

export function Score() {
  const match = useLive((s) => s.match);
  const balls = useLive((s) => s.balls);
  const caughtUp = useLive((s) => s.caughtUp);
  const status = useLive((s) => s.status);
  const last = balls.at(-1);
  if (!match || (!last && !caughtUp)) {
    return <section className="score" aria-label="Score" aria-busy="true"><div className="skeleton tall" /></section>;
  }
  const batting = last ? battingTeam(last) : match.battingTeamId;
  const other = match.teams.find((t) => t.id !== batting)!.id;
  const score = last?.score ?? match.score;
  const flash = caughtUp && last ? mark(last).tone : '';
  const first = balls.findLast((b) => b.innings === 1);
  return (
    <section className="score" aria-label="Score" style={teamColour(batting)}>
      {/* A new key restarts the animation for each ball. */}
      <div key={last?.seq} className={`flash ${flash}`} aria-hidden="true" />
      <div className="score-main">
        <p className="team"><i aria-hidden="true" />{shortName(batting)}</p>
        <p className="figures"><strong>{score.runs}<span>/</span>{score.wickets}</strong> <span className="overs">{score.overs} <small>overs</small></span></p>
      </div>
      <div className="score-side">
        <p className="situation">{situation(balls, match)}</p>
        <p className="rates">
          Run rate {score.runRate.toFixed(2)}
          {score.requiredRunRate !== null && last && !inningsOver(last) && <> · needs {score.requiredRunRate.toFixed(2)}</>}
        </p>
        <p className="rates" style={teamColour(other)}>
          {last?.innings === 2 && first ? <><i aria-hidden="true" />{shortName(other)} {first.score.runs}/{first.score.wickets} ({first.score.overs})</> : <>v {shortName(other)}</>}
        </p>
      </div>
      <p className={`live-mark ${status === 'live' ? 'on' : ''}`}><i aria-hidden="true" />{status === 'live' ? 'Live' : status === 'loading' ? 'Loading' : 'Offline'}</p>
    </section>
  );
}

/** One polite update per ball for screen readers, or only for what matters most. */
export function Announcer() {
  const last = useLive((s) => s.balls.at(-1));
  const caughtUp = useLive((s) => s.caughtUp);
  const setting = useStore(settings, (s) => s.announce);
  let text = '';
  if (last && caughtUp && setting !== 'off') {
    const { tone, words } = mark(last);
    const over = ballsToNextOver(last) === 0;
    if (setting === 'all' || tone === 'wicket' || tone === 'four' || tone === 'six' || over) {
      text = `${words}. ${last.score.runs} for ${last.score.wickets}${over ? `, end of over ${last.over + 1}` : ''}.`;
      const done = result([last]);
      if (done) text += ` ${done}.`;
    }
  }
  return <p className="sr" aria-live="polite" aria-atomic="true">{text}</p>;
}
