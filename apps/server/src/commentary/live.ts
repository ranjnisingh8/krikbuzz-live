// Background writers: fresher commentary lines and innings summaries. Neither ever holds up a
// ball. Any instance may run them; a lock lets one at a time do each job.
import type { Ball, Highlight } from '@krikbuzz/contract';
import type { Logger } from 'pino';
import type { Model } from '../ai/model.ts';
import { firstReply } from '../ai/model.ts';
import { phrase } from '../ai/phrase.ts';
import { battingLine, bestBowlers, bowlingLine, fillFacts, topScorers } from '../ask/answers.ts';
import { batting, bowling, count, type Innings, loadMatch, overs } from '../ask/data.ts';
import type { Db } from '../db.ts';
import { BALL_SELECT, ballView, type BallRow } from '../match/view.ts';
import { BANK } from './bank.ts';
import { ALLOWED_WORDS, problem } from './check.ts';
import { type BallFacts, classify, factsFromBall, fill, slots } from './facts.ts';

const TIMEOUT_MS = 4000;
const BATCH = 6;

/** Runs `work` unless another instance is already doing the same job. */
async function alone(db: Db, job: string, work: () => Promise<void>): Promise<void> {
  const client = await db.connect();
  const key = "hashtextextended($1, 0)";
  let failed: Error | undefined;
  try {
    const { rows } = await client.query(`SELECT pg_try_advisory_lock(${key}) AS mine`, [job]);
    if (!rows[0].mine) return;
    try {
      await work();
    } finally {
      // If this fails the connection is discarded, and the lock ends with it.
      await client.query(`SELECT pg_advisory_unlock(${key})`, [job]).catch((e: Error) => (failed = e));
    }
  } finally {
    client.release(failed);
  }
}

export const COMMENTARY_PROMPT = `You write live commentary for a cricket match: one line per ball, fresh and vivid but strictly factual.
The input is JSON: {"balls": [{"ballSeq", "outcome", "slots", "examples"}]}. "outcome" is all that is known about the ball.
"examples" are true lines for that ball. Write a new line that claims nothing they do not, in the same short, natural style. Most lines need only one or two slots.
Refer to people and scores only through the slots listed for that ball, written in braces, such as {batter}.
Never write digits, names, or number words that are not the outcome. Never mention the kind of shot, a direction, a fielding position, the pitch, the crowd, the weather or anything else not given.
Use only words from this list, exactly as written; any other word makes the line useless: ${ALLOWED_WORDS}
Each line has at most 90 characters. Reply with JSON only: {"lines": [{"ballSeq": number, "text": "..."}]}`;

/** What the model is told about the balls. */
export const commentaryInput = (balls: Iterable<[ballSeq: number, facts: BallFacts]>) => ({
  balls: [...balls].map(([ballSeq, f]) => {
    const lines = BANK[classify(f)];
    return {
      ballSeq, outcome: classify(f).replaceAll('_', ' '),
      slots: Object.entries(slots(f)).flatMap(([name, value]) => (value ? [`{${name}}`] : [])),
      examples: [0, 1, 2].map((i) => lines[(ballSeq + i) % lines.length]),
    };
  }),
});

/** Replaces the bank lines of the latest balls. Returns how many. */
export async function writeLiveLines(db: Db, matchId: string, models: Model[], after: number): Promise<{ last: number; written: number }> {
  const { rows } = await db.query<BallRow>(
    `${BALL_SELECT} JOIN matches m ON m.id = b.match_id
     WHERE b.match_id = $1 AND b.seq > greatest($2, m.last_seq - $3) AND b.created_at > now() - interval '30 s'
       AND c.source = 'ai_bank' AND c.bank_line_id NOT LIKE 'moment:%' ORDER BY b.seq`,
    [matchId, after, BATCH],
  );
  const balls = new Map(rows.map((r) => [r.seq, factsFromBall(ballView(r))]));
  if (!balls.size) return { last: after, written: 0 };
  const last = rows.at(-1)!.seq;
  const input = commentaryInput(balls);
  const reply = await firstReply(
    models, { purpose: 'commentary', system: COMMENTARY_PROMPT, input, maxTokens: 600, timeoutMs: TIMEOUT_MS },
    ({ lines }) => (Array.isArray(lines) ? (lines as unknown[]) : undefined),
  );
  let written = 0;
  for (const line of reply?.value ?? []) {
    const { ballSeq, text } = (line ?? {}) as { ballSeq?: unknown; text?: unknown };
    const facts = typeof ballSeq === 'number' ? balls.get(ballSeq) : undefined;
    if (!facts || typeof text !== 'string' || problem(text, facts)) continue;
    const filled = fill(text, slots(facts));
    if (!filled) continue;
    const { rowCount } = await db.query(
      `UPDATE commentary c SET text = $3, source = 'ai_live', model = $4, updated_at = now()
       FROM balls b WHERE b.id = c.ball_id AND b.match_id = $1 AND b.seq = $2 AND c.source = 'ai_bank'
         AND b.created_at > now() - interval '30 s'`,
      [matchId, ballSeq, filled, reply!.model],
    );
    written += rowCount ?? 0;
  }
  return { last, written };
}

/** The facts of a finished innings, chosen by code. */
export function summarise(innings: Innings) {
  const top = topScorers(batting(innings))[0]!;
  const best = bestBowlers(bowling(innings))[0]!;
  const perOver: Ball[][] = [];
  for (const b of innings.balls) (perOver[b.over] ??= []).push(b);
  const bigBalls = perOver.reduce((a, b) => (total(b) > total(a) ? b : a));
  const big = bigBalls[0]!.over;
  const facts = {
    innings: `${innings.batting} finished on ${innings.runs}/${innings.wickets} in ${overs(innings.legalBalls)} overs`,
    batter: battingLine(top), bowler: bowlingLine(best),
    over: `over ${big + 1} brought ${count(total(bigBalls), 'run')}`,
  };
  const highlights: Highlight[] = [
    { text: `Top score: ${facts.batter}`, evidence: top.seqs },
    { text: `Best bowling: ${facts.bowler}`, evidence: best.wicketSeqs },
    { text: `Biggest over: ${facts.over}`, evidence: bigBalls.map((b) => b.seq) },
  ];
  return { facts, highlights, example: '{{innings}}. With the bat, {{batter}}. With the ball, {{bowler}}. In all, {{over}}.' };
}
const total = (balls: Ball[]) => balls.reduce((n, b) => n + b.runs.total, 0);
const ABOUT = {
  innings: 'a complete statement of the team total', batter: "the leading batter's name and score",
  bowler: "the best bowler's name and figures", over: 'a complete statement about the most expensive over',
};

/** Writes the summary of each innings that has finished and has none. Returns how many. */
export async function writeSummaries(db: Db, matchId: string, models: Model[]): Promise<number> {
  const { rows } = await db.query<{ id: string; round_no: number }>(
    `SELECT i.id, i.round_no FROM matches m JOIN innings i ON i.match_id = m.id AND i.round_no >= m.current_round - 1
     WHERE m.id = $1 AND i.status = 'completed' AND NOT EXISTS (SELECT 1 FROM innings_summaries WHERE innings_id = i.id)
     ORDER BY i.round_no, i.innings_no`, [matchId],
  );
  for (const { id, round_no } of rows) {
    const innings = (await loadMatch(db, matchId, round_no))!.innings.find((i) => i.id === id)!;
    const { facts, highlights, example } = summarise(innings);
    const own = models.length ? await phrase(models, 'summary', ABOUT, example, TIMEOUT_MS) : undefined;
    await db.query(
      'INSERT INTO innings_summaries (innings_id, text, highlights, source) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      [id, fillFacts(own ?? example, facts), JSON.stringify(highlights), own ? 'ai_live' : 'template'],
    );
  }
  return rows.length;
}

export function startWriters(options: {
  db: Db; matchId: string; models: Model[]; log: Logger; everyMs: number;
  /** Whether anybody is watching. Without viewers, live lines would waste the allowance. */
  watched(): boolean;
  announce(): void;
}) {
  const { db, matchId, models, log, everyMs, watched, announce } = options;
  let after = 0;
  const job = (name: string, ms: number, work: () => Promise<number>) => {
    let busy = false;
    return setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await alone(db, `${name} ${matchId}`, async () => {
          if (await work()) announce();
        });
      } catch (error) {
        log.error({ err: error }, `could not write ${name}`);
      } finally {
        busy = false;
      }
    }, ms);
  };
  const timers = [
    job('summaries', 1000, () => writeSummaries(db, matchId, models)),
    ...(models.length
      ? [job('commentary', everyMs, async () => {
          if (!watched()) return 0;
          const { last, written } = await writeLiveLines(db, matchId, models, after);
          after = last;
          return written;
        })]
      : []),
  ];
  return { close: () => timers.forEach(clearInterval) };
}
