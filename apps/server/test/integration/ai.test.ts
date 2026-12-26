import { randomUUID } from 'node:crypto';
import type { Ball } from '@krikbuzz/contract';
import { commentaryMessage, inningsSummaryMessage } from '@krikbuzz/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTokens } from '../../src/auth/tokens.ts';
import { DEMO, simulate } from '../../src/match/writer.ts';
import { loadMatch } from '../../src/ask/data.ts';
import { createClient, newFan } from '../client.ts';
import { QUESTIONS } from '../questions.ts';
import { loadNames, numbers } from '../numbers.ts';
import { helpful, startStandIn } from '../stand-in.ts';
import { startInstance, startTestServer, TEST_SECRET, type Instance } from '../test-server.ts';
import { watch } from '../viewer.ts';

// `plain` has no model at all. `smart` uses the stand-in, on the same database.
let plain: Instance;
let smart: Instance;
let standIn: Awaited<ReturnType<typeof startStandIn>>;
beforeAll(async () => {
  standIn = await startStandIn();
  plain = await startTestServer('ai');
  smart = await startInstance(plain.databaseUrl, { models: [standIn.settings], commentaryMs: 300 });
  await loadNames(plain.db);
});
afterAll(async () => {
  await Promise.all([plain.close(), smart.close()]);
  await standIn.close();
});

const q = async (sql: string, values: unknown[] = []) => (await plain.db.query(sql, values)).rows;
/** A new fan each time, so that the limit on model calls never decides a test. Made without
 *  signing up, because password hashing is slow on purpose. */
const tokens = createTokens(TEST_SECRET);
const ask = async (server: Instance, question: string) => {
  const call = createClient(server.baseUrl);
  const id = randomUUID();
  await q("INSERT INTO users (id, email, name, password_hash) VALUES ($1::uuid, $1::text || '@example.com', 'Fan', 'x')", [id]);
  const token = await tokens.issue(id);
  const reply = await call('POST', '/api/matches/demo/ask', { token, body: { question } });
  expect(reply.status).toBe(200);
  return reply.body as { answer: string; kind: string; evidence: number[]; asOfSeq: number };
};
const progress = async () =>
  (await q(`SELECT i.innings_no AS innings, i.legal_balls AS balls, i.wickets, i.target, i.runs FROM matches m JOIN innings i ON i.match_id = m.id
    AND i.round_no = m.current_round AND i.status <> 'completed' WHERE m.id = 'demo' ORDER BY i.innings_no LIMIT 1`))[0];
/** Plays on to the middle of a chase, where every kind of question has an answer. */
async function toMidChase() {
  for (;;) {
    const p = await progress();
    if (p.innings === 2 && p.balls >= 50 && p.balls <= 80 && p.balls % 6 && p.wickets > 0 && p.target - p.runs > 40) return;
    await simulate(plain.db, DEMO, p.innings === 1 ? 12 : p.balls < 44 ? 6 : 1);
  }
}

it('answers before the first ball', async () => {
  for (const question of ['What is the score?', 'Who is the top scorer?', 'What is the required rate?', 'What is the partnership?']) {
    expect(await ask(plain, question)).toMatchObject({ kind: 'answered', answer: expect.stringContaining('No ball has been bowled') });
  }
});

it('stores every ball with a bank line, none with the emergency template', async () => {
  await simulate(plain.db, DEMO, 36);
  expect(await q("SELECT DISTINCT source FROM commentary WHERE source <> 'ai_live'")).toEqual([{ source: 'ai_bank' }]);
  expect(await q('SELECT 1 FROM commentary WHERE bank_line_id IS NULL')).toEqual([]);
});

it('explains that there is no required rate in the first innings', async () => {
  while ((await progress()).innings !== 1) await simulate(plain.db, DEMO, 6);
  await simulate(plain.db, DEMO, 1);
  if ((await progress()).innings === 1) expect((await ask(plain, 'What is the required rate?')).answer).toContain('no target yet');
});

describe('questions in the middle of a chase', () => {
  for (const [name, server] of [['without a model', () => plain], ['with a model', () => smart]] as const) {
    it(`are all answered from the data, ${name}`, { timeout: 90_000 }, async () => {
      for (let match = 0; match < 2; match++) {
        await toMidChase();
        const x = await numbers(plain.db);
        const chasing = x.team[1].split(' ')[1]!;
        const wrong: unknown[] = [];
        for (let i = 0; i < QUESTIONS.length; i += 10) {
          await Promise.all(QUESTIONS.slice(i, i + 10).map(async ([template, expected]) => {
            const question = template.replace('{chasing}', chasing);
            const reply = await ask(server(), question);
            const missing = expected === 'refused' ? [] : expected(x).filter((part) => !reply.answer.includes(part));
            const ok = expected === 'refused' ? reply.kind === 'refused' : reply.kind === 'answered' && !missing.length;
            if (!ok || /[{}]|undefined|NaN|null/.test(reply.answer)) wrong.push({ question, answer: reply.answer, kind: reply.kind, missing });
          }));
        }
        expect(wrong, JSON.stringify(wrong, null, 1)).toEqual([]);
        await simulate(plain.db, DEMO, 36);
        await simulate(plain.db, DEMO, 36);
      }
    });
  }

  it('evidence points to balls of this match', async () => {
    await toMidChase();
    const { answer, evidence, asOfSeq } = await ask(plain, 'How many sixes in the match?');
    const [{ last_seq, first }] = await q(`SELECT last_seq, (SELECT min(b.seq) FROM balls b JOIN innings i ON i.id = b.innings_id AND i.round_no = current_round) AS first FROM matches`);
    expect(asOfSeq).toBe(last_seq);
    expect(answer).toMatch(/as of \d+\.\d overs/i);
    for (const seq of evidence) expect(seq >= first && seq <= last_seq).toBe(true);
  });
});

it('never repeats a number a model made up', async () => {
  await toMidChase();
  standIn.use((task) => task === 'question' ? { intent: 'score', players: ['Kohli'], over: 999 } : { text: 'Rao made 999 runs, {{figures}}' });
  for (const question of ['Compare Rao and Koya', 'How many runs did Rao score?', 'blah blah blah', 'What is the partnership?']) {
    expect((await ask(smart, question)).answer).not.toContain('999');
  }
  standIn.use(() => 'hang');
  const start = performance.now();
  expect((await ask(smart, 'How many runs did Rao score?')).kind).toBe('answered');
  expect(performance.now() - start).toBeLessThan(5000);
  standIn.use(helpful);
});

describe('live commentary', () => {
  it('replaces bank lines, tells viewers of both instances, and never changes a fact', async () => {
    standIn.use(helpful);
    const viewers = [plain, smart].map((s) => watch(s.baseUrl, 'matchId=demo'));
    await Promise.all(viewers.map((v) => v.opened()));
    await new Promise((r) => setTimeout(r, 200));
    for (let i = 0; i < 12; i++) {
      await simulate(plain.db, DEMO, 1);
      plain.announce(DEMO);
      await new Promise((r) => setTimeout(r, 150));
    }
    const fresh = (v: (typeof viewers)[number]) => v.messages.filter((m) => m.type === 'commentary');
    await Promise.all(viewers.map((v) => v.until(() => fresh(v).length > 0)));
    await new Promise((r) => setTimeout(r, 1500));
    expect(fresh(viewers[0]!)).toEqual(fresh(viewers[1]!));
    const { balls } = (await createClient(plain.baseUrl)('GET', '/api/matches/demo/balls?since=0')).body as { balls: Ball[] };
    for (const m of fresh(viewers[0]!)) {
      const { ballSeq, commentary } = commentaryMessage.parse(m);
      const stored = balls.find((b) => b.seq === ballSeq)!;
      expect(stored.commentary).toEqual(commentary);
      const sent = viewers[0]!.balls().find((b) => b.seq === ballSeq);
      if (sent) expect({ ...stored, commentary: null }).toEqual({ ...sent, commentary: null });
    }
    viewers.forEach((v) => v.close());
  });

  it('keeps the bank line when the model invents something, and asks nothing when nobody watches', async () => {
    standIn.use((task, input) => task === 'commentary'
      ? { lines: input.balls.map((b: any) => ({ ballSeq: b.ballSeq, text: 'The crowd roars as {batter} reaches 87!' })) } : helpful(task, input));
    const asked = () => standIn.requests.filter((r) => r.task === 'commentary').length;
    await new Promise((r) => setTimeout(r, 1000));
    const before = asked();
    await simulate(plain.db, DEMO, 3);
    await new Promise((r) => setTimeout(r, 1000));
    expect(asked()).toBe(before);
    const v = watch(smart.baseUrl, 'matchId=demo');
    await v.opened();
    await simulate(plain.db, DEMO, 3);
    await new Promise((r) => setTimeout(r, 1500));
    expect(asked()).toBeGreaterThan(before);
    expect(await q("SELECT 1 FROM commentary WHERE text LIKE '%87!%' OR text LIKE '%crowd%'")).toEqual([]);
    // The model is told the kind of ball, never a score.
    for (const r of standIn.requests.filter((x) => x.task === 'commentary')) expect(JSON.stringify(r.input.balls.map((b: any) => [b.outcome, b.slots]))).not.toMatch(/\d/);
    v.close();
    standIn.use(helpful);
  });
});

it('summarises each innings once, with facts that match the balls', async () => {
  const viewers = [plain, smart].map((s) => watch(s.baseUrl, 'matchId=demo'));
  await Promise.all(viewers.map((v) => v.opened()));
  const [{ round }] = await q('SELECT current_round AS round FROM matches');
  while ((await q('SELECT current_round AS round FROM matches'))[0].round === round) await simulate(plain.db, DEMO, 6);
  const ofRound = (v: (typeof viewers)[number]) => v.messages.filter((m) => m.type === 'innings_summary' && m.round === round && m.innings === 2);
  await Promise.all(viewers.map((v) => v.until(() => ofRound(v).length > 0)));
  await new Promise((r) => setTimeout(r, 1200));
  for (const v of viewers) expect(ofRound(v)).toHaveLength(1);
  const summary = inningsSummaryMessage.parse(ofRound(viewers[0]!)[0]);
  const second = (await loadMatch(plain.db, DEMO, round))!.innings[1]!;
  expect(summary.text).toContain(`${second.runs}/${second.wickets}`);
  expect(summary.highlights).toHaveLength(3);
  expect(await q('SELECT innings_id FROM innings_summaries GROUP BY 1 HAVING count(*) > 1')).toEqual([]);
  viewers.forEach((v) => v.close());
});

it('publishes chat the model finds safe, and blocks what it does not', async () => {
  const say = async (server: Instance, text: string) => {
    const call = createClient(server.baseUrl);
    const { token } = (await call('POST', '/api/auth/signup', { body: newFan() })).body;
    return (await call('POST', '/api/matches/demo/chat', { token, body: { text } })).status;
  };
  expect(await say(smart, 'anyone watching from Pune?')).toBe(201);
  expect(await say(plain, 'anyone watching from Pune?')).toBe(503);
  expect(await say(smart, 'shut up you idiot')).toBe(422);
  standIn.use(() => ({ status: 500 }));
  expect(await say(smart, 'anyone watching from Pune?')).toBe(503);
  expect(await say(smart, 'What a shot!')).toBe(201);
  standIn.use(helpful);
});
