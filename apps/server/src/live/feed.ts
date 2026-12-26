// Live messages other than balls: chat, closed and scored overs, the leaderboard, fresher
// commentary and innings summaries.
//
// Like balls, they are read from the database by every instance, never carried by Redis. So a
// fan sees chat from both instances even when Redis is down, at most 500 ms later.
import { BUCKETS } from '@krikbuzz/contract';
import type { Logger } from 'pino';
import { lastMessageId, messagesAfter } from '../chat/messages.ts';
import type { Db } from '../db.ts';
import { leaderboard } from '../play/leaderboard.ts';
import { bucketFor } from '../play/predictions.ts';

const CHECK_MS = 500; // balls are checked more often, by the hub
const LEADERBOARD_MS = 1000;

interface OverRow {
  at: number;
  round_no: number;
  innings_no: number;
  over_no: number;
  status: 'live' | 'completed' | 'settled';
  runs: number;
  crowd: Record<string, number>;
}
interface Position {
  chat: number;
  locked: number;
  settled: number;
  /** Balls whose fresher line was sent, and innings whose summary was. */
  lines: Set<number>;
  summaries: Set<string>;
  leaderboardDue: boolean;
  leaderboardAt: number;
  busy: boolean;
  again: boolean;
}

export function createFeed(
  db: Db, matchIds: string[], broadcast: (matchId: string, json: string) => void, log: Logger,
) {
  const positions = new Map<string, Position>();

  /** Overs that have begun, in playing order. `at` numbers them across rounds. */
  const oversAfter = async (matchId: string, after: number): Promise<OverRow[]> =>
    (await db.query<OverRow>(
      `SELECT * FROM (
         SELECT i.round_no * 40 + (i.innings_no - 1) * 20 + o.over_no AS at,
           i.round_no, i.innings_no, o.over_no, o.status, o.runs,
           (SELECT coalesce(jsonb_object_agg(bucket, n), '{}') FROM (
              SELECT bucket, count(*) AS n FROM predictions WHERE over_id = o.id GROUP BY bucket) c) AS crowd
         FROM matches m
         JOIN innings i ON i.match_id = m.id AND i.round_no >= m.current_round - 1
         JOIN overs o ON o.innings_id = i.id AND o.status IN ('live', 'completed', 'settled')
         WHERE m.id = $1
           AND i.round_no * 40 + (i.innings_no - 1) * 20 + o.over_no > $2
       ) t ORDER BY at`,
      [matchId, after],
    )).rows;

  /** Live lines of the last 40 balls. A small window, because older balls are never rewritten. */
  const freshLines = async (matchId: string) =>
    (await db.query<{ seq: number; text: string }>(
      `SELECT b.seq, c.text FROM matches m JOIN balls b ON b.match_id = m.id AND b.seq > m.last_seq - 40
       JOIN commentary c ON c.ball_id = b.id AND c.source = 'ai_live' WHERE m.id = $1 ORDER BY b.seq`, [matchId],
    )).rows;
  const newSummaries = async (matchId: string) =>
    (await db.query(
      `SELECT i.id, i.round_no, i.innings_no, s.text, s.highlights FROM matches m
       JOIN innings i ON i.match_id = m.id AND i.round_no >= m.current_round - 1
       JOIN innings_summaries s ON s.innings_id = i.id WHERE m.id = $1 ORDER BY i.round_no, i.innings_no`, [matchId],
    )).rows;

  async function start(matchId: string): Promise<Position> {
    const [chat, overs, lines, summaries] = await Promise.all([
      lastMessageId(db, matchId), oversAfter(matchId, 0), freshLines(matchId), newSummaries(matchId),
    ]);
    return {
      chat,
      locked: overs.at(-1)?.at ?? 0,
      settled: overs.filter((o) => o.status === 'settled').at(-1)?.at ?? 0,
      lines: new Set(lines.map((l) => l.seq)), summaries: new Set(summaries.map((s) => s.id)),
      leaderboardDue: false, leaderboardAt: 0, busy: true, again: false,
    };
  }

  async function look(matchId: string, p: Position) {
    const send = (message: object) => broadcast(matchId, JSON.stringify(message));

    for (const message of await messagesAfter(db, matchId, p.chat)) {
      p.chat = message.id;
      send({ type: 'chat', message });
    }
    // Overs lock and settle strictly in order, so one position for each is enough.
    for (const o of await oversAfter(matchId, Math.min(p.locked, p.settled))) {
      const over = { round: o.round_no, innings: o.innings_no, over: o.over_no };
      if (o.at > p.locked) {
        p.locked = o.at;
        const crowd = Object.fromEntries(BUCKETS.map((b) => [b, o.crowd[b] ?? 0]));
        send({ type: 'prediction_lock', ...over, crowd });
      }
      if (o.status === 'settled' && o.at > p.settled) {
        p.settled = o.at;
        p.leaderboardDue = true;
        send({ type: 'over_settled', ...over, runs: o.runs, bucket: bucketFor(o.runs) });
      }
    }
    const lines = await freshLines(matchId);
    for (const { seq, text } of lines) {
      if (!p.lines.has(seq)) send({ type: 'commentary', ballSeq: seq, commentary: { text, source: 'ai_live' } });
    }
    p.lines = new Set(lines.map((l) => l.seq));
    for (const s of await newSummaries(matchId)) {
      if (p.summaries.has(s.id)) continue;
      p.summaries.add(s.id);
      send({ type: 'innings_summary', round: s.round_no, innings: s.innings_no, text: s.text, highlights: s.highlights });
    }
    if (p.leaderboardDue && Date.now() - p.leaderboardAt >= LEADERBOARD_MS) {
      p.leaderboardDue = false;
      p.leaderboardAt = Date.now();
      send({ type: 'leaderboard', leaderboard: await leaderboard(db, matchId, 'all', 10) });
    }
  }

  async function check(matchId: string) {
    let p = positions.get(matchId);
    if (p?.busy) {
      p.again = true;
      return;
    }
    if (p) p.busy = true;
    else {
      p = { chat: 0, locked: 0, settled: 0, lines: new Set(), summaries: new Set(), leaderboardDue: false, leaderboardAt: 0, busy: true, again: false };
      positions.set(matchId, p);
      try {
        // Begin from now: a new instance must not repeat old messages.
        const { again: _, ...fresh } = await start(matchId);
        Object.assign(p, fresh);
      } catch (error) {
        log.error({ err: error, matchId }, 'could not start the live feed');
        positions.delete(matchId); // tried again by the timer
        return;
      }
    }
    try {
      do {
        p.again = false;
        await look(matchId, p);
      } while (p.again);
    } catch (error) {
      log.error({ err: error, matchId }, 'could not read live updates'); // tried again by the timer
    } finally {
      p.busy = false;
    }
  }

  const timer = setInterval(() => matchIds.forEach((id) => void check(id)), CHECK_MS);
  return {
    ready: () => Promise.all(matchIds.map(check)),
    check: (matchId: string) => void check(matchId),
    close: () => clearInterval(timer),
  };
}
