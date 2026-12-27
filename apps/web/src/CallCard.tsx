import type { Prediction } from '@krikbuzz/contract';
import { useState } from 'react';
import { ballsToNextOver, plural } from './cricket.ts';
import { type Bucket, type Crowd, inningsOver, overKey, type OverRef } from './live.ts';
import { live, MATCH, useLive } from './match.ts';
import { addCall, request, RequestFailed, session, withAccount } from './session.ts';
import { useStore } from './store.ts';

export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+'];
export const label = (bucket: string) => bucket.replace('-', '–');
const same = (c: Prediction, o: OverRef) => c.round === o.round && c.innings === o.innings && c.over === o.over;

/** The call for the next over, and under it how the running over is going for this fan. */
export function CallCard({ name = 'Your call' }: { name?: string }) {
  const last = useLive((s) => s.balls.at(-1));
  const next = useLive((s) => s.match?.nextPrediction ?? null);
  const calls = useStore(session, (s) => s.calls);
  const [busy, setBusy] = useState<Bucket | null>(null);
  const [problem, setProblem] = useState('');

  // The over began, but the server has not told us the next one yet.
  const begun = next && last && last.round === next.round && (last.innings > next.innings || (last.innings === next.innings && last.over >= next.over));
  const open = next && !begun ? next : null;
  const mine = open && calls?.find((c) => same(c, open));

  async function call(bucket: Bucket) {
    if (!open) return;
    setBusy(bucket);
    setProblem('');
    try {
      const { round, innings, over } = open;
      const { prediction } = await request<{ prediction: Prediction }>('POST', `/matches/${MATCH}/predictions`, { round, innings, over, bucket });
      addCall(prediction);
    } catch (error) {
      const { code, message } = error as RequestFailed;
      if (code === 'OVER_LOCKED') setProblem('Too late: that over has just begun. Predict the next one.');
      else if (code === 'ALREADY_PREDICTED') setProblem('You have already predicted this over.');
      else setProblem(message);
      live.refresh();
    } finally {
      setBusy(null);
    }
  }

  const nextMatch = open && last && open.round !== last.round;
  const nextInnings = open && last && !nextMatch && open.innings !== last.innings;
  const title = !open ? 'Predict the next over' : nextMatch ? 'Predict over 1 of the next match' : nextInnings ? 'Predict over 1 of the second innings' : `Predict over ${open.over + 1}`;
  const left = last && !inningsOver(last) ? ballsToNextOver(last) : 0;
  return (
    <section className="call" aria-label={name}>
      <div className="call-head">
        <h2>{title}: how many runs?</h2>
        {open && (nextMatch || (nextInnings && !inningsOver(last!))
          ? <p>Closes when {nextMatch ? 'the next match' : 'the second innings'} starts</p>
          : <p className="closing"><Pips left={left} />{left ? `Closes in ${plural(left, 'ball')}` : 'Closes with the next ball'}</p>)}
      </div>
      <div className="buckets" role="group" aria-label={`${title}, runs`}>
        {BUCKETS.map((b) => (
          <button key={b} disabled={!open || busy !== null || Boolean(mine)} aria-pressed={mine?.bucket === b}
            onClick={() => withAccount('You need a free account to predict.', () => void call(b))}>
            <strong>{label(b)}</strong> <span>{mine?.bucket === b ? 'your call' : busy === b ? 'sending' : 'runs'}</span>
          </button>
        ))}
      </div>
      {problem ? <p className="problem" role="alert">{problem}</p>
        : <p className="quiet">{mine ? 'Prediction locked in. Good luck.' : open ? 'Tap a range. Right range: 10 points, one range off: 3.' : 'Predictions open again in a moment.'}</p>}
      <Running />
    </section>
  );
}

/** Balls left before the call closes, drawn as balls. */
const Pips = ({ left }: { left: number }) => (
  <span className="pips" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <i key={i} className={i < left ? 'on' : ''} />)}</span>
);

function Running() {
  const last = useLive((s) => s.balls.at(-1));
  const crowd = useLive((s) => (last ? s.crowds[overKey(last)] : undefined));
  const runs = useLive((s) => (last ? s.balls.reduce((n, b) => (b.innings === last.innings && b.over === last.over ? n + b.runs.total : n), 0) : 0));
  const settled = useLive((s) => s.settled);
  const calls = useStore(session, (s) => s.calls);
  if (!last) return null;
  const mine = calls?.find((c) => same(c, last));
  const done = settled && calls?.find((c) => same(c, settled) && c.status === 'settled');
  const total = crowd ? BUCKETS.reduce((n, b) => n + crowd[b], 0) : 0;
  return (
    <>
      {done && !mine && (
        <p className="outcome" role="status">Over {settled.over + 1} went for {settled.runs}. You called {label(done.bucket)}: <strong>{done.points ? `+${done.points}` : 'no'} points</strong></p>
      )}
      {(mine || total > 0) && (
        <div className="running">
          <p>Over {last.over + 1} so far: <strong>{plural(runs, 'run')}</strong>{mine && <>. You called <strong>{label(mine.bucket)}</strong></>}</p>
          {crowd && total > 0 && <CrowdBars crowd={crowd} total={total} />}
        </div>
      )}
    </>
  );
}

function CrowdBars({ crowd, total }: { crowd: Crowd; total: number }) {
  return (
    <dl className="crowd" aria-label={`What ${plural(total, 'fan')} called`}>
      {BUCKETS.map((b) => {
        const share = Math.round((100 * crowd[b]) / total);
        return <div key={b}><dt>{label(b)}</dt><dd><i style={{ width: `${share}%` }} /><span>{share}%</span></dd></div>;
      })}
    </dl>
  );
}
