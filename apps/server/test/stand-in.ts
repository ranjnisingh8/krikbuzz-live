// A stand-in for a model provider: a local HTTP server that speaks the same protocol, so the
// real adapter is what gets tested. It is only ever used by tests.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ProviderSettings } from '../src/ai/model.ts';

type Reply = Record<string, unknown> | string | { status: number; retryAfter?: number } | 'hang';
/** Decides the reply from the system prompt and the input. */
export type Script = (task: 'moderation' | 'question' | 'phrase' | 'commentary', input: any) => Reply;

const taskOf = (system: string) =>
  system.includes('moderate the public chat') ? 'moderation'
  : system.includes('sort questions') ? 'question'
  : system.includes('live commentary') ? 'commentary' : 'phrase';

/** A well-behaved model, as far as fixed rules can imitate one. */
export const helpful: Script = (task, input) => {
  if (task === 'moderation') {
    return { verdict: /idiot|trash|hate|gadha/i.test(input.message) ? 'abusive' : 'safe' };
  }
  if (task === 'question') return { intent: /kaun khel/i.test(input.question) ? 'current_batters' : 'unsupported', players: [], over: null };
  if (task === 'phrase') return { text: `So far: ${Object.keys(input.facts).map((n) => `{{${n}}}`).join('. ')}.` };
  const words: Record<string, string> = {
    dot: 'No run off {bowler} this time.', one: 'A tidy single to {batter}.', two: 'Two more for {batter}, well run.',
    four: 'Lovely from {batter}: four!', six: 'Six! Superb from {batter}.',
  };
  return { lines: input.balls.map((b: any) => ({ ballSeq: b.ballSeq, text: words[b.outcome] ?? 'Steady cricket from both sides.' })) };
};

export async function startStandIn(first: Script = helpful) {
  let script = first;
  const requests: { task: string; input: any; authorization: string | undefined; body: any }[] = [];
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text);
    const task = taskOf(body.messages[0].content);
    const input = JSON.parse(body.messages[1].content);
    requests.push({ task, input, authorization: req.headers.authorization, body });
    const reply = script(task, input);
    if (reply === 'hang') return;
    if (typeof reply === 'object' && typeof reply.status === 'number') {
      return void res.writeHead(reply.status, reply.retryAfter ? { 'retry-after': String(reply.retryAfter) } : {}).end('{}');
    }
    const content = typeof reply === 'string' ? reply : JSON.stringify(reply);
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content } }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const settings: ProviderSettings = {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, key: 'stand-in-key', model: 'stand-in',
    perMinute: 100_000, perDay: 1_000_000,
  };
  return {
    settings, requests,
    use: (next: Script) => (script = next),
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}
