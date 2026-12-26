// Lets a model put calculated facts into words, without seeing the facts.
import { firstReply, type Model, type Purpose } from './model.ts';

/** The only words a model may add. None compares, judges or counts anything. */
const WORDS = new Set(`
a after an and are as at been being but by far figures for from had has have here his her in is it its match now of on
or right side since so stands stand still that the their them there these they this those to together today was were while with
innings batting bowling batter bowler batters bowlers partnership rate strike economy runs balls over overs added adding made scored
taken conceded current currently far meanwhile also both players player sides comparison between compared
`.trim().split(/\s+/));

const SYSTEM = `You write one short, plain sentence or two about a cricket match for a fan.
You are given named facts. You cannot see their values. Put each fact in the text once, as its name in double braces, such as {{names}}.
Use only simple linking words. Never write a digit, a number word, a player or team name, a comparison, an opinion or anything not given.
The input is JSON: {"facts": {name: description}, "example": "..."}. Reply with JSON only: {"text": "..."}`;

/** Why the text may not be used, or null. */
export function phraseProblem(text: string, names: string[]): string | null {
  if (text.length > 300) return 'too long';
  const used = [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!);
  if (used.length !== names.length || names.some((n) => !used.includes(n))) return 'wrong facts';
  const rest = text.replace(/\{\{\w+\}\}/g, ' ');
  if (/[^A-Za-z\s.,:;'-]/.test(rest)) return 'digits or symbols';
  const strange = (rest.toLowerCase().match(/[a-z]+/g) ?? []).find((w) => !WORDS.has(w));
  return strange ? `word not allowed: ${strange}` : null;
}

/** The model's wording, still with {{facts}}, or undefined to use the example. */
export async function phrase(
  models: Model[], purpose: Purpose, facts: Record<string, string>, example: string, timeoutMs: number,
): Promise<string | undefined> {
  const names = Object.keys(facts);
  const reply = await firstReply(
    models, { purpose, system: SYSTEM, input: { facts, example }, maxTokens: 300, timeoutMs },
    ({ text }) => (typeof text === 'string' && !phraseProblem(text, names) ? text.trim() : undefined),
  );
  return reply?.value;
}
