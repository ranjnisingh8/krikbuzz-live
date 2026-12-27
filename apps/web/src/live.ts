// Keeps one gap-free live connection, and turns it into what the screens show.
//
// The stream starts at the first ball of the current match, so score, scorecard and commentary
// all come from the same balls. After a break it continues from the last ball received. It works
// without React, so it can be tested alone.
import type {
  Ball, ChatMessage, chatHistoryResponse, Highlight, leaderboardResponse, matchesResponse,
} from '@krikbuzz/contract';
import type { z } from 'zod';
import { createStore } from './store.ts';

export type Match = z.infer<typeof matchesResponse>['matches'][number];
export type Leader = z.infer<typeof leaderboardResponse>['leaderboard'][number];
export type Bucket = '0-5' | '6-10' | '11+';
export type OverRef = { round: number; innings: number; over: number };
export type Crowd = Record<Bucket, number>;
export interface Settled extends OverRef {
  runs: number;
  bucket: Bucket;
}
export interface Summary {
  round: number;
  innings: number;
  text: string;
  highlights: Highlight[];
}
export interface LiveState {
  /** `reconnecting` keeps everything on screen. */
  status: 'loading' | 'live' | 'reconnecting';
  match: Match | null;
  /** Every ball of the current match so far. */
  balls: Ball[];
  /** The match before, if it was watched to its end. */
  previous: Ball[];
  /** False while old balls are still arriving, when nothing should be announced or animated. */
  caughtUp: boolean;
  chat: ChatMessage[];
  leaders: Leader[] | null;
  crowds: Record<string, Crowd>;
  settled: Settled | null;
  summaries: Summary[];
}
export const overKey = (o: OverRef) => `${o.round}/${o.innings}/${o.over}`;

type Get = <T>(path: string) => Promise<T>;
export interface LiveOptions {
  matchId: string;
  get: Get;
  socketUrl: string;
  WebSocket?: new (url: string) => WebSocket;
  random?: () => number;
  /** Reconnect if nothing arrives for this long. A ball is due every 3 s. */
  silenceMs?: number;
}

const KEEP_CHAT = 300;

export function createLive(options: LiveOptions) {
  const { matchId, get, socketUrl, random = Math.random, silenceMs = 9000 } = options;
  const Socket = options.WebSocket ?? WebSocket;
  const store = createStore<LiveState>({
    status: 'loading', match: null, balls: [], previous: [], caughtUp: false, chat: [], leaders: null,
    crowds: {}, settled: null, summaries: [],
  });

  // Many balls arrive at once after a break. They are collected and shown together.
  let state = store.get();
  let scheduled = false;
  function change(part: Partial<LiveState>) {
    state = { ...state, ...part };
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      store.set(state);
    }, 16);
  }

  let socket: WebSocket | undefined;
  let last = 0;
  let caughtUpAt = 0;
  let attempts = 0;
  let stopped = true;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let silence: ReturnType<typeof setTimeout> | undefined;

  async function loadMatch(): Promise<Match> {
    const { matches } = await get<{ matches: Match[] }>('/matches');
    const match = matches.find((m) => m.id === matchId);
    if (!match) throw new Error('The match does not exist');
    return match;
  }
  /** The next open over and the score come from the server. Failure is harmless: it is asked again. */
  const refresh = () => void loadMatch().then((match) => change({ match }), () => {});

  function addChat(messages: ChatMessage[]) {
    const known = new Set(state.chat.map((m) => m.id));
    const added = messages.filter((m) => !known.has(m.id));
    if (!added.length) return;
    change({ chat: [...state.chat, ...added].sort((a, b) => a.id - b.id).slice(-KEEP_CHAT) });
  }
  const loadChat = (before?: number) =>
    get<z.infer<typeof chatHistoryResponse>>(`/matches/${matchId}/chat${before ? `?before=${before}` : ''}`)
      .then(({ messages }) => {
        addChat(messages);
        return messages.length;
      });
  const loadLeaders = () =>
    get<{ leaderboard: Leader[] }>(`/matches/${matchId}/leaderboard`).then(({ leaderboard }) => change({ leaders: leaderboard.slice(0, 10) }));
  /** The summary of a finished innings that ended before we joined. */
  function loadSummary(round: number, innings: number) {
    void get<{ summary: { text: string; highlights: Highlight[] } | null }>(`/matches/${matchId}/scorecard?round=${round}&innings=${innings}`)
      .then(({ summary }) => summary && addSummary({ round, innings, ...summary }), () => {});
  }
  const addSummary = (s: Summary) => {
    if (state.summaries.some((x) => x.round === s.round && x.innings === s.innings)) return;
    change({ summaries: [...state.summaries, s].slice(-4) });
  };

  async function connect() {
    clearTimeout(retry);
    clearTimeout(silence);
    let match: Match;
    try {
      match = await loadMatch();
    } catch {
      return again();
    }
    if (stopped) return;
    const { balls } = state;
    // A new match began while we were away, or the server's data was reset: start afresh.
    if (!balls.length || balls[0]!.round !== match.round || last > match.lastSeq) {
      last = match.roundStartSeq - 1;
      change({ balls: [], previous: [] });
    }
    caughtUpAt = match.lastSeq;
    change({ match, caughtUp: last >= caughtUpAt });
    if (match.innings === 2) loadSummary(match.round, 1);
    const ws = new Socket(`${socketUrl}?matchId=${encodeURIComponent(matchId)}&since=${last}`);
    socket = ws;
    // Also covers a connection that never opens, or stops halfway through the old balls.
    silence = setTimeout(again, silenceMs);
    untilDone(ws, () => loadChat());
    untilDone(ws, loadLeaders);
    ws.onopen = () => {
      if (ws !== socket) return;
      attempts = 0;
      change({ status: 'live' });
    };
    ws.onmessage = ({ data }) => {
      if (ws !== socket) return;
      receive(JSON.parse(String(data)));
    };
    ws.onclose = () => {
      if (ws === socket) again();
    };
  }

  /** Repeats a failed request for as long as this connection lasts. */
  function untilDone(ws: WebSocket, work: () => Promise<unknown>) {
    work().catch(() => setTimeout(() => ws === socket && untilDone(ws, work), 3000));
  }

  function drop() {
    const ws = socket;
    socket = undefined;
    ws?.close();
  }

  function again() {
    drop();
    clearTimeout(silence);
    if (stopped) return;
    if (state.status === 'live') change({ status: 'reconnecting' });
    // Quick at first, then slower. Random, so that a restarted server is not hit all at once.
    const most = Math.min(8000, 500 * 2 ** attempts++);
    clearTimeout(retry);
    retry = setTimeout(connect, 250 + random() * most);
  }

  function receive(message: { type: string } & Record<string, any>) {
    switch (message.type) {
      case 'ball': return addBall(message as unknown as Ball);
      case 'chat': return addChat([message.message]);
      case 'leaderboard': return change({ leaders: message.leaderboard });
      case 'commentary':
        return change({
          balls: state.balls.map((b) => (b.seq === message.ballSeq ? { ...b, commentary: message.commentary } : b)),
        });
      case 'prediction_lock': {
        const crowds = Object.entries({ ...state.crowds, [overKey(message as unknown as OverRef)]: message.crowd }).slice(-10);
        return change({ crowds: Object.fromEntries(crowds) });
      }
      case 'over_settled': {
        const { round, innings, over, runs, bucket } = message as unknown as Settled;
        return change({ settled: { round, innings, over, runs, bucket } });
      }
      case 'innings_summary': {
        const { round, innings, text, highlights } = message as unknown as Summary;
        return addSummary({ round, innings, text, highlights });
      }
      case 'resync':
        last = 0;
        change({ balls: [], previous: [] });
        return again();
      // Anything else belongs to a newer server.
    }
  }

  function addBall(ball: Ball) {
    clearTimeout(silence);
    silence = setTimeout(again, silenceMs);
    if (ball.seq <= last) return;
    if (ball.seq !== last + 1) return again(); // never show a gap: ask again from the last ball
    last = ball.seq;
    const first = state.balls[0];
    if (first && first.round !== ball.round) {
      change({ previous: state.balls, balls: [ball], crowds: {} });
    } else change({ balls: [...state.balls, ball] });
    if (ball.seq >= caughtUpAt && !state.caughtUp) change({ caughtUp: true });
    // Asked at every ball until the answer is right: an over can begin while the page is still
    // connecting, and then nobody tells us.
    const next = state.match?.nextPrediction;
    if (state.caughtUp && (!next || hasBegun(next, ball) || inningsOver(ball))) refresh();
  }

  return {
    store,
    loadEarlierChat: () => loadChat(state.chat[0]?.id),
    loadLeaders,
    refresh,
    /** For a message this fan just sent, which may arrive by reply before it arrives live. */
    addChat,
    start() {
      if (!stopped) return;
      stopped = false;
      void connect();
    },
    stop() {
      stopped = true;
      clearTimeout(retry);
      clearTimeout(silence);
      drop();
    },
    /** Reconnects at once, for example when the network returns or the page is shown again. */
    wake() {
      if (stopped || state.status === 'live') return;
      attempts = 0;
      drop();
      void connect();
    },
  };
}
export type Live = ReturnType<typeof createLive>;

/** Whether the over in `next` has begun by this ball, so that it can no longer be predicted. */
export const hasBegun = (next: OverRef, { round, innings, over }: OverRef) =>
  round !== next.round ? round > next.round : innings !== next.innings ? innings > next.innings : over >= next.over;

/** Whether the innings ended with this ball. */
export const inningsOver = ({ score }: Ball) => score.wickets === 10 || score.legalBalls === 120 || score.runsNeeded === 0;
