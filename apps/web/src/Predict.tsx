import type { Prediction } from '@krikbuzz/contract';
import { useEffect, useState } from 'react';
import { CallCard, label } from './CallCard.tsx';
import type { Leader } from './live.ts';
import { live, MATCH, useLive, useWide } from './match.ts';
import { get, loadCalls, session, withAccount } from './session.ts';
import { useStore } from './store.ts';

export function Predict() {
  const wide = useWide();
  const user = useStore(session, (s) => s.user);
  const calls = useStore(session, (s) => s.calls);
  const settled = useLive((s) => s.settled);
  // Our own points come with the next read after an over is scored.
  useEffect(() => {
    if (settled) loadCalls().catch(() => {});
  }, [settled]);
  const scored = calls?.filter((c) => c.status === 'settled') ?? [];
  return (
    <>
      {!wide && <CallCard />}
      <Ranks />
      <div className="panel">
        <h2>Your calls</h2>
        {!user ? <><p>Call overs and collect points with a free account.</p><button className="main" onClick={() => withAccount('You need a free account to call overs and collect points.', () => {})}>Create an account or sign in</button></>
          : !calls ? <p className="quiet">Loading your calls</p>
          : !calls.length ? <p>Call the runs in the next over, and it will appear here.</p>
          : <>
              {scored.length > 0 && <p className="quiet">Last {scored.length} scored: {scored.filter((c) => c.points === 10).length} exact.</p>}
              <ul className="calls">{calls.slice(0, 20).map((c) => <Call key={c.id} call={c} />)}</ul>
            </>}
      </div>
    </>
  );
}

function Call({ call: c }: { call: Prediction }) {
  const outcome = c.status === 'pending' ? 'waiting' : c.status === 'void' ? 'not bowled' : c.points ? `+${c.points}` : '0';
  return (
    <li><span>Over {c.over + 1}<small>match {c.round}, innings {c.innings}</small></span><span>{label(c.bucket)}</span><strong className={c.points === 10 ? 'exact' : ''}>{outcome}</strong></li>
  );
}

function Ranks() {
  const all = useLive((s) => s.leaders);
  const round = useLive((s) => s.match?.round);
  const settled = useLive((s) => s.settled);
  const user = useStore(session, (s) => s.user);
  const [scope, setScope] = useState<'all' | 'round'>('all');
  const [thisMatch, setThisMatch] = useState<Leader[] | null>(null);
  const [failed, setFailed] = useState(false);
  // The live feed carries the overall top ten. This match's board is read when asked for.
  useEffect(() => {
    if (scope !== 'round') return;
    get<{ leaderboard: Leader[] }>(`/matches/${MATCH}/leaderboard?scope=round`)
      .then((r) => { setThisMatch(r.leaderboard.slice(0, 10)); setFailed(false); }, () => setFailed(true));
  }, [scope, round, settled]);
  const rows = scope === 'all' ? all : thisMatch;
  return (
    <div className="panel">
      <h2>Leaderboard</h2>
      <div className="switch" role="group" aria-label="Leaderboard">
        <button aria-pressed={scope === 'all'} onClick={() => { setScope('all'); live.loadLeaders().catch(() => {}); }}>All matches</button>
        <button aria-pressed={scope === 'round'} onClick={() => setScope('round')}>This match</button>
      </div>
      {failed && scope === 'round' ? <p role="alert">The leaderboard could not be loaded. It will try again after the next over.</p>
        : !rows ? <p className="quiet">Loading</p>
        : !rows.length ? <p>No calls scored yet. The first points come when an over ends.</p>
        : (
          <table className="ranks">
            <caption className="sr">Top ten</caption>
            <thead><tr><th scope="col">Fan</th><th scope="col">Exact</th><th scope="col">Calls</th><th scope="col">Points</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.userId} className={r.userId === user?.id ? 'in' : ''}>
                <th scope="row"><span className="rank">{r.rank}</span>{r.name}{r.userId === user?.id && ' (you)'}</th><td>{r.exact}</td><td>{r.predictions}</td><td><strong>{r.points}</strong></td>
              </tr>))}
            </tbody>
          </table>
        )}
    </div>
  );
}
