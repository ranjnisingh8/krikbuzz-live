// The one way to reach a language model. Works with any provider that offers an
// OpenAI-compatible chat endpoint, so changing provider is a matter of settings.
import type { Logger } from 'pino';

/** Most important first. When requests run short, the last ones stop first. */
export type Purpose = 'moderation' | 'ask' | 'summary' | 'commentary';
/** The share of the allowance after which each purpose must stop. */
const SHARE: Record<Purpose, number> = { moderation: 1, ask: 0.8, summary: 0.6, commentary: 0.5 };

export interface Request {
  purpose: Purpose;
  system: string;
  /** Data for the model. Sent as JSON, so that text from a fan stays visibly data. */
  input: unknown;
  maxTokens: number;
  timeoutMs: number;
}
export interface Model {
  name: string;
  /** The JSON object the model replied with. Throws if there is none in time. */
  ask(request: Request): Promise<Record<string, unknown>>;
}
export interface ProviderSettings {
  /** Up to and including the version, such as https://example.com/v1 */
  url: string;
  key: string;
  model: string;
  /** How much a reasoning model may think first, such as `minimal`. Sent only if set. */
  reasoning?: string | undefined;
  perMinute: number;
  perDay: number;
}

const FAILURES_BEFORE_PAUSE = 5;
const PAUSE_MS = 60_000;

export class ModelUnavailable extends Error {}

export function createModel(settings: ProviderSettings, log: Logger, now: () => number = Date.now): Model {
  const endpoint = `${settings.url.replace(/\/+$/, '')}/chat/completions`;
  const name = settings.model;
  let failures = 0;
  let pausedUntil = 0;
  let sent: number[] = []; // times within the last minute
  let day = '';
  let today = 0;

  function reserve(purpose: Purpose) {
    const time = now();
    if (time < pausedUntil) throw new ModelUnavailable(`${name} is paused`);
    const date = new Date(time).toISOString().slice(0, 10);
    if (date !== day) [day, today] = [date, 0];
    sent = sent.filter((t) => t > time - 60_000);
    const share = SHARE[purpose];
    if (sent.length >= settings.perMinute * share || today >= settings.perDay * share) {
      throw new ModelUnavailable(`${name} has no requests left for ${purpose}`);
    }
    sent.push(time);
    today++;
  }

  function pause(ms: number, reason: string) {
    pausedUntil = now() + ms;
    failures = 0;
    log.warn({ model: name, ms, reason }, 'model paused');
  }

  return {
    name,
    async ask({ purpose, system, input, maxTokens, timeoutMs }) {
      reserve(purpose);
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          signal: AbortSignal.timeout(timeoutMs),
          headers: { 'content-type': 'application/json', authorization: `Bearer ${settings.key}` },
          body: JSON.stringify({
            model: name,
            temperature: purpose === 'commentary' ? 0.9 : 0,
            max_tokens: maxTokens,
            ...(settings.reasoning ? { reasoning_effort: settings.reasoning } : {}),
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: JSON.stringify(input) },
            ],
          }),
        });
        if (res.status === 429) {
          const wait = Number(res.headers.get('retry-after'));
          pause(wait > 0 ? Math.min(wait * 1000, 3_600_000) : PAUSE_MS, 'the provider says to slow down');
          throw new ModelUnavailable(`${name} is rate limited`);
        }
        // The body of an error may repeat the request, so only the status is reported.
        if (!res.ok) throw new Error(`${name} replied ${res.status}`);
        const reply = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
        const parsed = parseObject(reply.choices?.[0]?.message?.content);
        failures = 0;
        return parsed;
      } catch (error) {
        if (!(error instanceof ModelUnavailable) && ++failures >= FAILURES_BEFORE_PAUSE) {
          pause(PAUSE_MS, 'repeated failures');
        }
        throw error;
      }
    },
  };
}

/** Reads a JSON object, also from inside a Markdown code block. */
function parseObject(content: unknown): Record<string, unknown> {
  if (typeof content === 'string') {
    try {
      const value: unknown = JSON.parse(content.replace(/^\s*```(?:json)?|```\s*$/g, ''));
      if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch {
      // Reported below, without the text.
    }
  }
  throw new Error('the model did not reply with a JSON object');
}

/** Asks each model in turn until one gives a reply that `read` accepts. */
export async function firstReply<T>(
  models: Model[], request: Request, read: (reply: Record<string, unknown>) => T | undefined,
): Promise<{ value: T; model: string } | undefined> {
  for (const model of models) {
    try {
      const value = read(await model.ask(request));
      if (value !== undefined) return { value, model: model.name };
    } catch {
      // Expected when a provider is down; `createModel` logs when it stays down.
    }
  }
  return undefined;
}
