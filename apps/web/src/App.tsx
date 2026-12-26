import { useEffect, useState } from 'react';
import { AccountButton, SignIn } from './Account.tsx';
import { Ask } from './Ask.tsx';
import { Card } from './Card.tsx';
import { Chat } from './Chat.tsx';
import { LiveFeed } from './Live.tsx';
import { useLive, useWide } from './match.ts';
import { Predict } from './Predict.tsx';
import { Announcer, Score } from './Score.tsx';

const TABS = [['live', 'Live'], ['card', 'Card'], ['predict', 'Predict'], ['chat', 'Chat'], ['ask', 'Ask']] as const;
type Tab = (typeof TABS)[number][0];

function useTab(): Tab {
  const read = () => (TABS.find(([id]) => id === location.hash.slice(1))?.[0] ?? 'live');
  const [tab, setTab] = useState<Tab>(read);
  useEffect(() => {
    const on = () => setTab(read());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return tab;
}

export function App() {
  const tab = useTab();
  const wide = useWide();
  const status = useLive((s) => s.status);
  const started = useLive((s) => s.match !== null);
  // On a wide screen the match and card are always there; the tabs switch the right column.
  const side = tab === 'live' || tab === 'card' ? 'predict' : tab;
  const show = (id: Tab) => (wide ? id === 'live' || id === 'card' || id === side : id === tab);
  const tabs = (items: readonly (typeof TABS)[number][], current: Tab, className: string) => (
    <nav className={className} aria-label={wide ? 'Take part' : 'Screens'}>
      {items.map(([id, label]) => <a key={id} href={`#${id}`} aria-current={id === current ? 'page' : undefined}>{label}</a>)}
    </nav>
  );

  return (
    <>
      <header className="top">
        <h1><img src="/ball.svg" alt="" width="24" height="24" /> Krikbuzz Live</h1>
        <AccountButton />
      </header>
      <div className={`notice ${status === 'reconnecting' ? 'on' : ''}`} role="status">
        {status === 'reconnecting' && 'Reconnecting. The score below may be a few balls old.'}
      </div>
      <Score />
      <Announcer />
      {!started && status === 'loading' ? <Slow /> : null}
      <main className="columns">
        <section className="column card-column" aria-label="Scorecard" hidden={!show('card')}><Card /></section>
        <section className="column" aria-label="Live match" hidden={!show('live')}><LiveFeed /></section>
        <div className="column side" hidden={wide ? false : !['predict', 'chat', 'ask'].includes(tab)}>
          {wide && tabs(TABS.slice(2), side, 'side-tabs')}
          <section aria-label="Predict" hidden={!show('predict')}><Predict /></section>
          <section aria-label="Chat" className="fill" hidden={!show('chat')}><Chat visible={show('chat')} /></section>
          <section aria-label="Ask the match" className="fill" hidden={!show('ask')}><Ask /></section>
        </div>
      </main>
      {!wide && tabs(TABS, tab, 'bottom-tabs')}
      <SignIn />
    </>
  );
}

/** Loading normally takes a moment. If it does not, say so. */
function Slow() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(timer);
  }, []);
  return slow ? <p className="pad" role="status">Still trying to reach the match. It will appear here as soon as the server answers.</p> : null;
}
