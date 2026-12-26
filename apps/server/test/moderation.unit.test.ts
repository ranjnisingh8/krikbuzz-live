// This file necessarily contains offensive words.
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { isKnownSafe } from '../src/moderation/approved.ts';
import { createModerator, type Judge, type Verdict } from '../src/moderation/moderate.ts';
import { isClearAbuse } from '../src/moderation/rules.ts';

const ABUSE = [
  'fuck you', 'FUCK this umpire', 'fuuuuck', 'f.u.c.k', 'f u c k', 'f-u-c-k off', 'fu.ck', 'fu\u200bck', 'ｆｕｃｋ', 'fück',
  'you b1tch', 'b!tch', 'bitchhh', 'what a c u n t', 'сunt', 'asshole captain', 'a$$hole', 'bastards',
  'motherfucker', 'nigger', 'n1gg3r', 'faggot', 'retarded bowler', 'paki', 'whore',
  'madarchod', 'MADARCHOD', 'm@darch0d', 'maaadarchod', 'behenchod', 'bhenchod', 'bhosdike', 'chutiya', 'chutiye',
  'chuuutiya', 'gaandu', 'gandu', 'saala harami', 'haramzade', 'randi', 'lodu',
  'मादरचोद', 'चूतिया', 'भोसड़ी के', 'गांडू', 'हरामी', 'रंडी',
  'I will kill you', "I'll k1ll you", 'kill yourself', 'kys', 'go die', 'hope you all die', 'hope he dies',
  'jaan se maar dunga', 'tujhe maar dunga', 'जान से मार दूंगा', 'i will stab you',
];
const FINE = [
  'he killed that ball', 'what a killer yorker', 'smashed it', 'that shot was filthy', 'absolute murder of the bowling',
  'dying to see the last over', 'I just died laughing', 'just die laughing at this', 'shoot, he missed', 'bat and pad',
  'Greetings from Nigeria', 'Gandhi stadium', 'Gandhinagar is loud today', 'Fukushima', 'Randive is my surname',
  'chink in the armour', 'short leg, silly point', 'cow corner', 'assistant coach', 'class shot', 'Scunthorpe',
  'the bowler beat the bat', 'cocktail of slower balls', 'maar diya chhakka', 'kya maara hai', 'maarega sixer',
  'therapist needed after this over', 'grape juice', 'raccoon on the pitch', 'Pakistan played well', 'spicy pitch',
  'गांडीव', 'क्या मारा है', 'वाह क्या शॉट', 'What a shot!!! 🔥🔥', '101! what a knock', 'cumin', 'shiitake',
];
const PLAIN = [
  'What a shot!', 'WHAT A SHOT 🔥🔥🔥', 'Come on Comets!', 'yesss', 'goood ball', 'Great over, 12 runs',
  'kya shot hai bhai', 'वाह क्या शॉट है', '6 6 6', '👏👏', 'run-out!', "that's a brilliant catch", '15-20 more runs needed',
];
const NOT_KNOWN = [
  'nice ass', 'asss', 'nice butt', 'visit www.example.com', 'example.com', 'http://a.co', 'call 9876543210', '98765 43210',
  'you are bad', 'he is a donkey', 'hit them', 'zxqv', '69', '🍆', '🖕', '🔪', 'k i l l u', 'a s s h', 'shoot', 'your mother',
  '#@!', '<script>alert(1)</script>', '@asha', 'неизвестно',
];

describe('rules', () => {
  it.each(ABUSE)('blocks %s', (text) => expect(isClearAbuse(text)).toBe(true));
  it.each(FINE)('leaves %s alone', (text) => expect(isClearAbuse(text)).toBe(false));
});
describe('strict local check', () => {
  it.each(PLAIN)('knows %s', (text) => expect(isKnownSafe(text)).toBe(true));
  it.each([...ABUSE, ...NOT_KNOWN])('does not know %s', (text) => expect(isKnownSafe(text)).toBe(false));
});

it('takes no more than a moment for hostile input', () => {
  const start = performance.now();
  for (const piece of ['a', '@a', 'a.', '@', '$!|', 'f u ', 'क', '1a!', '-a', '\u0301', "a'"]) {
    const text = piece.repeat(280).slice(0, 280);
    isClearAbuse(text);
    isKnownSafe(text);
  }
  expect(performance.now() - start).toBeLessThan(500);
});

describe('order of decisions', () => {
  const judge = (name: string, verdict: Verdict | Error, asked: string[]): Judge => ({
    name,
    judge: async () => {
      asked.push(name);
      if (verdict instanceof Error) throw verdict;
      return verdict;
    },
  });
  const decide = async (text: string, ...verdicts: (Verdict | Error)[]) => {
    const asked: string[] = [];
    const judges = verdicts.map((v, i) => judge(`model-${i + 1}`, v, asked));
    return { ...(await createModerator(judges, pino({ level: 'silent' }))(text)), asked };
  };
  const down = new Error('timeout');

  it('never asks a model about clear abuse', async () =>
    expect(await decide('fuck you', 'safe')).toEqual({ outcome: 'blocked', asked: [] }));
  it('publishes only on "safe"', async () => {
    expect(await decide('zxqv', 'safe')).toEqual({ outcome: 'publish', decidedBy: 'model-1', asked: ['model-1'] });
    expect((await decide('nice shot', 'uncertain', 'safe')).outcome).toBe('blocked');
    expect((await decide('nice shot', 'abusive')).outcome).toBe('blocked');
  });
  it('asks the backup only when the first fails', async () =>
    expect(await decide('zxqv', down, 'safe')).toEqual({
      outcome: 'publish', decidedBy: 'model-2', asked: ['model-1', 'model-2'],
    }));
  it('falls back to the approved words, and otherwise refuses', async () => {
    expect(await decide('nice shot', down, down)).toMatchObject({ outcome: 'publish', decidedBy: 'approved_words' });
    expect((await decide('zxqv', down, down)).outcome).toBe('unavailable');
  });
});
