// Decides whether a message may be published (SPEC section 10). Nothing is published without a
// positive "safe" from an AI judge or the strict local check.
import type { Logger } from 'pino';
import { isKnownSafe } from './approved.ts';
import { isClearAbuse } from './rules.ts';

export type Verdict = 'safe' | 'abusive' | 'uncertain';
/** An AI model that judges a message. It throws if it cannot answer in time. */
export interface Judge {
  name: string;
  judge(text: string): Promise<Verdict>;
}
export type Decision =
  | { outcome: 'publish'; decidedBy: string }
  | { outcome: 'blocked' }
  | { outcome: 'unavailable' };

/** `judges` in order of preference. Empty until the AI adapter arrives in build step 5. */
export function createModerator(judges: Judge[], log: Logger) {
  return async (text: string): Promise<Decision> => {
    if (isClearAbuse(text)) return { outcome: 'blocked' };
    for (const { name, judge } of judges) {
      try {
        return (await judge(text)) === 'safe'
          ? { outcome: 'publish', decidedBy: name }
          : { outcome: 'blocked' };
      } catch (error) {
        log.warn({ err: error, judge: name }, 'moderation model failed'); // never the text
      }
    }
    return isKnownSafe(text) ? { outcome: 'publish', decidedBy: 'approved_words' } : { outcome: 'unavailable' };
  };
}
export type Moderator = ReturnType<typeof createModerator>;
