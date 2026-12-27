// Decides whether a line may be said about a ball. Used on the whole bank by the tests, and on
// every line a live model writes. When in doubt the answer is no: the ball keeps its bank line.
import { BANK, MOMENTS } from './bank.ts';
import { type BallFacts, classify, momentOf } from './facts.ts';

const SLOTS = new Set(['batter', 'partner', 'bowler', 'out', 'fielder', 'how', 'runs', 'score', 'team']);

type Rule = [words: string, holds: (f: BallFacts) => boolean];
const scored = (n: number) => (f: BallFacts) => f.runsBat === n && f.delivery !== 'wide';
const kind = (...kinds: string[]) => (f: BallFacts) => kinds.includes(f.wicket?.kind ?? '');
/** Words that claim something about the ball, and when that is true. */
const CLAIMS: Rule[] = [
  ['six|sixes|maximum|launches|huge', (f) => f.boundary === 6 && f.runsBat === 6],
  ['four|fourth', scored(4)],
  ['three', (f) => scored(3)(f) || momentOf(f) === 'hundred'], // "three figures"
  ['third', scored(3)],
  ['two|couple|second', scored(2)],
  ['single|just the one', (f) => scored(1)(f) || classify(f) === 'wide_boundary'], // "a single wide"
  ['off strike|change ends|cross', (f) => scored(1)(f) && f.delivery === 'legal'],
  ['boundary', (f) => f.boundary !== 0 || classify(f) === 'run_four'],
  ['rope', (f) => f.boundary !== 0],
  ['clears|over the rope|goes big', (f) => f.boundary === 6],
  ['all run|every one of them run|all of them run', (f) => f.runsBat > 0 && f.boundary === 0],
  ['no run|dot|nothing added|wasted|quiet|stays at|still \\{score\\}|cannot score|no addition', (f) => f.total === 0 || kind('run_out')(f)],
  ['wide', (f) => f.delivery === 'wide'],
  ['no-ball|noball', (f) => f.delivery === 'noball'],
  ['free hit', (f) => f.delivery === 'noball' || f.isFreeHit],
  ['extra|extras', (f) => f.delivery !== 'legal' || f.byes + f.legByes > 0],
  ['byes', (f) => f.byes + f.legByes > 0],
  ['leg-byes|body', (f) => f.legByes > 0],
  ['wicket|out|gone|departs|walks off|strikes|dismissed|stumps|bails', (f) => f.wicket !== null || /^(six|win)$/.test(classify(f))],
  ['bowled', (f) => kind('bowled')(f) || classify(f) === 'caught_bowled'],
  ['caught|catch|catches', kind('caught')],
  ['lbw|trapped|traps', kind('lbw')],
  ['stumped|stump|stumping', kind('stumped')],
  ['hit wicket', kind('hit_wicket')],
  ['run out|run-out', kind('run_out')],
  ['win|wins|won|winning|victory|over: |chase', (f) => f.wins],
  ['fifty|half-century', (f) => momentOf(f) === 'fifty'],
  ['hundred|century|figures', (f) => momentOf(f) === 'hundred'],
  ['duck|without scoring', (f) => momentOf(f) === 'duck'],
  ['last over|final over|this late', (f) => f.over === 19],
];
const RULES = CLAIMS.map(([words, holds]) => ({ find: new RegExp(`(?<![\\w-])(?:${words})(?![\\w-])`, 'i'), holds }));

/** Harmless words a live model may use besides those in the bank. Nothing here states a fact. */
const NEUTRAL = `
a again all and another as at away but by can does for from gets gives goes good great has have here in into is it its just
keeps lovely makes more much neat nice now of off on once only side simple so solid some steady tidy that the their them there
they this through to up well what when with won't work yet pressure bowling batting fine perfect response answer asks tight
smart clever calm moves along ticks total adds added wanted needed exactly brilliant superb classy value reward rewarded
bring delivers delivered adding alongside together reach reaching bringing taking giving sending score scoreboard board fans enjoy enjoys
`.trim().split(/\s+/);

const words = (line: string) => line.replace(/\{\w+\}/g, ' ').toLowerCase().match(/[a-z]+(?:[-'][a-z]+)*/g) ?? [];
const KNOWN = new Set([...Object.values(BANK), ...Object.values(MOMENTS)].flat().flatMap(words).concat(NEUTRAL));

/** Every word a live line may use. The model is told, so that it does not write in vain. */
export const ALLOWED_WORDS: string = [...KNOWN].sort().join(' ');

/** Why the line may not be used, or null if it may. `line` still has its slots. */
export function problem(line: string, f: BallFacts): string | null {
  if (line.length < 8 || line.length > 140) return 'wrong length';
  for (const [, name] of line.matchAll(/\{(\w+)\}/g)) if (!SLOTS.has(name!)) return `unknown slot ${name}`;
  const text = line.replace(/\{\w+\}/g, '');
  if (/[^A-Za-z\s.,!?:;'’-]/.test(text)) return 'digits or symbols';
  const strange = words(line).find((w) => !KNOWN.has(w));
  if (strange) return `unknown word ${strange}`;
  for (const { find, holds } of RULES) {
    const claim = find.exec(line);
    if (claim && !holds(f)) return `claims "${claim[0]}"`;
  }
  return null;
}
