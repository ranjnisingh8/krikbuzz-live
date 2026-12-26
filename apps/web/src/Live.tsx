import type { Ball } from '@krikbuzz/contract';
import { battingFigures, bowlingFigures } from '@krikbuzz/contract/figures';
import { memo, useMemo, useState } from 'react';
import { CallCard } from './CallCard.tsx';
import { mark, plural, result } from './cricket.ts';
import { inningsOver } from './live.ts';
import { useLive } from './match.ts';

export function Chip({ ball }: { ball: Ball }) {
  const { text, tone, words } = mark(ball);
  return <span className={`chip ${tone}`}><span aria-hidden="true">{text}</span><span className="sr">{words}</span></span>;
}

export function LiveFeed() {
  const balls = useLive((s) => s.balls);
  const previous = useLive((s) => s.previous);
  const caughtUp = useLive((s) => s.caughtUp);
  const [shown, setShown] = useState(18);
  const last = balls.at(-1);
  if (!last) {
    return (
      <>
        <CallCard />
        {caughtUp
          ? <div className="panel empty"><h2>First ball coming up</h2><p>Every ball appears here as it is bowled.</p></div>
          : <div className="skeleton feed" aria-busy="true" />}
      </>
    );
  }
  const ended = result(previous);
  const recent = balls.slice(-shown).reverse();
  return (
    <>
      <article className="latest" aria-label="Latest ball">
        <Chip ball={last} />
        <div>
          <p className="latest-label">{last.label} · {last.bowler.name} to {last.batter.name}</p>
          <p className="latest-text">{last.commentary.text}</p>
        </div>
      </article>
      <ThisOver last={last} balls={balls} />
      <CallCard />
      <AtCrease balls={balls} last={last} />
      <Summaries />
      <div className="panel">
        <h2>Ball by ball</h2>
        <ol className="feed" reversed>
          {recent.slice(1).map((b, i) => <Row key={b.seq} ball={b} overEnd={recent[i]!.over !== b.over || recent[i]!.innings !== b.innings} />)}
        </ol>
        {shown < balls.length && <button className="plain" onClick={() => setShown(shown + 40)}>Show earlier balls</button>}
        {shown >= balls.length && ended && <p className="quiet">Previous match: {ended}.</p>}
      </div>
    </>
  );
}

function ThisOver({ last, balls }: { last: Ball; balls: Ball[] }) {
  const over = balls.filter((b) => b.over === last.over && b.innings === last.innings);
  const runs = over.reduce((n, b) => n + b.runs.total, 0);
  return (
    <div className="this-over">
      <p><strong>Over {last.over + 1}:</strong> {plural(runs, 'run')}{over.some((b) => b.wicket) && `, ${plural(over.filter((b) => b.wicket).length, 'wicket')}`}</p>
      <ol>{over.map((b) => <li key={b.seq}><Chip ball={b} /></li>)}</ol>
    </div>
  );
}

const Row = memo(function Row({ ball: b, overEnd }: { ball: Ball; overEnd: boolean }) {
  return (
    <li className={overEnd ? 'over-end' : ''}>
      {overEnd && <p className="over-line">End of over {b.over + 1}: {b.score.runs}/{b.score.wickets}</p>}
      <span className="label">{b.label}</span><Chip ball={b} /><p>{b.commentary.text}</p>
    </li>
  );
});

function AtCrease({ balls, last }: { balls: Ball[]; last: Ball }) {
  const { batters, bowler } = useMemo(() => {
    const innings = balls.filter((b) => b.innings === last.innings);
    const lines = battingFigures(innings);
    // Whoever was in for the last ball and is not out. A new batter appears with the next ball.
    const batters = lines.filter((b) => !b.out && (b.id === last.batter.id || b.id === last.nonStriker.id));
    return { batters, bowler: bowlingFigures(innings).find((b) => b.id === last.bowler.id)! };
  }, [balls, last]);
  if (inningsOver(last)) return null;
  return (
    <dl className="crease">
      {batters.map((b) => <div key={b.id}><dt>{b.name}</dt><dd><strong>{b.runs}</strong> ({b.balls})</dd></div>)}
      {batters.length === 1 && <div><dt>New batter</dt><dd>coming in</dd></div>}
      <div><dt>{bowler.name}</dt><dd><strong>{bowler.wickets}/{bowler.runs}</strong> ({Math.floor(bowler.legalBalls / 6)}.{bowler.legalBalls % 6})</dd></div>
    </dl>
  );
}

function Summaries() {
  const match = useLive((s) => s.match);
  const summaries = useLive((s) => s.summaries);
  const latest = summaries.at(-1);
  const balls = useLive((s) => s.balls);
  if (!latest || !match) return null;
  const old = latest.round !== balls[0]?.round;
  if (old && balls.length > 30) return null;
  return (
    <details className="panel summary" open={!old && balls.at(-1)!.innings === latest.innings}>
      <summary>{old ? 'Last match: how the chase went' : `How the ${latest.innings === 1 ? 'first' : 'second'} innings went`}</summary>
      <p>{latest.text}</p>
      <ul>{latest.highlights.map((h) => <li key={h.text}>{h.text}</li>)}</ul>
    </details>
  );
}
