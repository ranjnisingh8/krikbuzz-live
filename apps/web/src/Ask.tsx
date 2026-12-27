import type { Ball } from '@krikbuzz/contract';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { plural } from './cricket.ts';
import { Chip } from './Live.tsx';
import { MATCH, useLive } from './match.ts';
import { request, withAccount } from './session.ts';

interface Entry {
  id: number;
  question: string;
  answer: string | null;
  kind: 'answered' | 'estimate' | 'refused' | 'failed' | 'waiting';
  evidence: number[];
}
const IDEAS = ['Who is the top scorer?', 'What is the required rate?', 'Who is the best bowler?', 'What is the partnership?', 'What happened in the last over?', 'What is a free hit?'];

export function Ask() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [text, setText] = useState('');
  const busy = entries.at(-1)?.kind === 'waiting';
  const end = useRef<HTMLLIElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' }); // returns a promise in newer browsers, which must not become a cleanup
  }, [entries]);

  async function ask(question: string) {
    const id = Date.now();
    const update = (part: Partial<Entry>) => setEntries((all) => all.map((e) => (e.id === id ? { ...e, ...part } : e)));
    setEntries((all) => [...all.slice(-19), { id, question, answer: null, kind: 'waiting', evidence: [] }]);
    setText('');
    try {
      const { answer, kind, evidence } = await request<{ answer: string; kind: Entry['kind']; evidence: number[] }>('POST', `/matches/${MATCH}/ask`, { question });
      update({ answer, kind, evidence });
    } catch (error) {
      update({ answer: (error as Error).message, kind: 'failed' });
      setText((now) => now || question);
    }
  }
  const start = (question: string) => {
    if (question.trim() && !busy) withAccount('You need a free account to ask about the match.', () => void ask(question.trim()));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    start(text);
  };

  return (
    <div className="panel talk">
      <h2>Ask the match</h2>
      <ol className="messages answers" tabIndex={0} aria-label="Questions and answers" aria-live="polite">
        {!entries.length && <li className="quiet">Answers are worked out from the balls of this match. Every number comes from the scorecard, never from the AI.</li>}
        {entries.map((e, i) => (
          <li key={e.id} ref={i === entries.length - 1 ? end : undefined}>
            <p className="question" dir="auto">{e.question}</p>
            <p className={e.kind}>{e.answer ?? 'Checking the scorecard'}</p>
            <Evidence seqs={e.evidence} />
          </li>
        ))}
      </ol>
      <div className={`ideas ${entries.length ? '' : 'open'}`} role="group" aria-label="Suggested questions">
        {IDEAS.map((idea) => <button key={idea} disabled={busy} onClick={() => start(idea)}>{idea}</button>)}
      </div>
      <form onSubmit={submit}>
        <label className="sr" htmlFor="ask-text">Your question</label>
        <input id="ask-text" value={text} maxLength={300} onChange={(e) => setText(e.target.value)} placeholder="Ask about this match" autoComplete="off" enterKeyHint="send" />
        <button className="main" disabled={!text.trim() || busy}>Ask</button>
      </form>
      <p className="fine-print">May use outside AI services. Don't share personal details.</p>
    </div>
  );
}

/** The balls behind an answer, while this match is still on screen. */
function Evidence({ seqs }: { seqs: number[] }) {
  const balls = useLive((s) => s.balls);
  const found = seqs.length ? balls.filter((b: Ball) => seqs.includes(b.seq)) : [];
  if (!found.length) return null;
  return (
    <details className="evidence">
      <summary>Show {plural(found.length, 'ball')} behind this</summary>
      <ul>{found.map((b) => <li key={b.seq}><span className="label">{b.label}</span><Chip ball={b} /><span>{b.commentary.text}</span></li>)}</ul>
    </details>
  );
}
