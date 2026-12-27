import type { ChatMessage } from '@krikbuzz/contract';
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { live, MATCH, useLive } from './match.ts';
import { request, type RequestFailed, session, withAccount } from './session.ts';
import { useStore } from './store.ts';

const MOST = 280;

export function Chat({ visible }: { visible: boolean }) {
  const messages = useLive((s) => s.chat);
  const user = useStore(session, (s) => s.user);
  const list = useRef<HTMLOListElement>(null);
  const atEnd = useRef(true);
  const [unread, setUnread] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [wait, setWait] = useState(0);
  const [more, setMore] = useState(true);

  const toEnd = () => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
    setUnread(false);
  };
  const newest = messages.at(-1)?.id;
  // Follow the newest message, unless the fan is reading older ones.
  useLayoutEffect(() => {
    if (!visible || !newest) return;
    if (atEnd.current) toEnd();
    else setUnread(true);
  }, [newest, visible]);
  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function earlier() {
    const box = list.current!;
    const height = box.scrollHeight;
    try {
      const count = await live.loadEarlierChat();
      if (count < 50) setMore(false);
      setTimeout(() => (box.scrollTop += box.scrollHeight - height), 40); // keep the same message in view
    } catch (error) {
      setProblem((error as Error).message);
    }
  }

  async function send() {
    setBusy(true);
    setProblem('');
    try {
      const { message } = await request<{ message: ChatMessage }>('POST', `/matches/${MATCH}/chat`, { text });
      setText('');
      atEnd.current = true;
      live.addChat([message]);
    } catch (error) {
      // The text stays in the box, to edit or send again.
      const { code, message, retryAfter } = error as RequestFailed;
      if (code === 'RATE_LIMITED') setWait(retryAfter || 10);
      setProblem(code === 'MODERATION_UNAVAILABLE' ? 'Limited chat: this message can\'t be checked right now, so it was not posted. Simple match talk still works.' : message);
    } finally {
      setBusy(false);
    }
  }
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() && !busy && !wait) withAccount('You need a free account to join the chat.', () => void send());
  };

  return (
    <div className="panel talk">
      <h2>Chat</h2>
      <ol className="messages" ref={list} tabIndex={0} aria-label="Messages"
        onScroll={({ currentTarget: t }) => {
          atEnd.current = t.scrollHeight - t.scrollTop - t.clientHeight < 60;
          if (atEnd.current) setUnread(false);
        }}>
        {more && messages.length >= 50 && <li><button className="plain" onClick={() => void earlier()}>Show earlier messages</button></li>}
        {!messages.length && <li className="quiet">No messages yet. Say hello.</li>}
        {messages.map((m) => (
          <li key={m.id} className={m.user.id === user?.id ? 'mine' : ''}>
            <p><strong>{m.user.name}</strong> <time dateTime={m.createdAt}>{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></p>
            <p dir="auto">{m.text}</p>
          </li>
        ))}
      </ol>
      {unread && <button className="unread" onClick={toEnd}>New messages</button>}
      <form onSubmit={submit}>
        <label className="sr" htmlFor="chat-text">Your message</label>
        <input id="chat-text" value={text} maxLength={MOST} onChange={(e) => setText(e.target.value)} placeholder="Say something about the match" autoComplete="off" enterKeyHint="send" aria-describedby="chat-problem" />
        <button className="main" disabled={!text.trim() || busy || wait > 0}>{wait > 0 ? `Wait ${wait}` : 'Send'}</button>
      </form>
      <p className="fine-print">Checked by outside AI services. Don't share personal details.</p>
      <p id="chat-problem" className="problem" role="alert">{problem && (wait > 0 || !problem.startsWith('You can send')) ? problem : ''}</p>
    </div>
  );
}
