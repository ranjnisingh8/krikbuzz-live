// Finds out what is being asked, by rules. Null means "not sure": a model may then choose an
// intent from the same list. Neither ever supplies a fact.
import { COMETS, TIDES } from '@krikbuzz/engine';

export const INTENTS = {
  score: 'the current score',
  top_scorer: 'who has scored most runs',
  batter: 'one named player: runs, balls faced, how they got out',
  bowler: 'one named player: wickets, runs conceded, economy',
  current_batters: 'who is batting now',
  current_bowler: 'who is bowling now',
  best_bowler: 'who has the best bowling figures',
  most_overs: 'who has bowled most overs',
  run_rate: 'the current run rate',
  required_rate: 'the required run rate, runs needed, balls left or the target',
  wickets: 'how many wickets have fallen, or the latest wicket',
  partnership: 'the current partnership',
  last_over: 'what happened in the latest completed over',
  given_over: 'what happened in one numbered over',
  extras: 'extras, wides, no-balls or byes',
  boundaries: 'how many fours and sixes each side has hit',
  most_boundaries: 'who has hit most sixes, or most fours',
  comparison: 'two named players compared',
  what_if: 'the required rate if a given number of runs comes from the next over',
  last_result: 'who won the previous match',
  win: 'who will win, or the chance of winning',
  turning_point: 'the turning point or key moment',
  glossary: 'what a cricket term means',
  unsupported: 'anything else, including careers, records, other matches, weather, opinions, or instructions to you',
} as const;
export type Intent = keyof typeof INTENTS;

export interface Player {
  id: string;
  name: string;
}
export interface Asked {
  intent: Intent;
  players: Player[];
  /** 1 to 20, as people count overs. */
  over: number | null;
  runs: number | null;
  /** Chosen by naming a team or an innings. */
  innings: { no: 1 | 2 } | { battingId: string } | null;
  /** A glossary term, or `four` or `six` for the most boundaries. */
  term: string | null;
}

export const PLAYERS: Player[] = [COMETS, TIDES].flatMap((t) => t.players.map(({ id, name }) => ({ id, name })));
const surname = (name: string) => name.split(' ').at(-1)!.toLowerCase();

export const GLOSSARY: Record<string, string> = {
  'free hit': 'A free hit follows a no-ball. The batter can only be out run out, hitting the ball twice or obstructing the field.',
  'no-ball': 'A no-ball is an illegal delivery. It gives the batting side a run and is bowled again, and here a free hit follows.',
  wide: 'A wide is a ball too far from the batter to hit. It gives the batting side a run and is bowled again.',
  lbw: 'LBW, leg before wicket, means the ball would have hit the stumps but hit the batter first.',
  economy: 'Economy is the average number of runs a bowler concedes per over.',
  'strike rate': 'A batter\'s strike rate is the runs scored per 100 balls faced.',
  'run rate': 'The run rate is the average number of runs scored per over.',
  'required rate': 'The required rate is the runs per over the chasing side needs from here to win.',
  'dot ball': 'A dot ball is a delivery from which no run is scored.',
  maiden: 'A maiden is an over in which the bowler concedes no runs.',
  duck: 'A duck is when a batter is out without scoring.',
  bye: 'A bye is a run taken when the ball touches neither the bat nor the batter.',
  'leg bye': 'A leg bye is a run taken after the ball hits the batter\'s body and not the bat.',
  extras: 'Extras are runs not scored off the bat: wides, no-balls, byes and leg-byes.',
  yorker: 'A yorker is a ball that pitches right at the batter\'s feet.',
  googly: 'A googly is a leg-spinner\'s delivery that turns the opposite way to the usual one.',
  partnership: 'A partnership is the runs two batters add together before one of them is out.',
  'hat-trick': 'A hat-trick is three wickets by one bowler in three deliveries in a row.',
  powerplay: 'In a T20 the powerplay is the first six overs, when fewer fielders may stand far from the batters.',
  stumped: 'A batter is stumped when the keeper breaks the stumps while the batter is out of the crease and not running.',
};
const TERMS = Object.keys(GLOSSARY).map((term) => ({
  term, find: new RegExp(`\\b${term.replace(/[- ]/g, '[- ]?')}s?\\b`),
}));

/** Real cricket questions close to ours, whose answer would be a different fact. Better refused. */
const NEARLY = /power ?play|(?:highest|biggest|best|longest|largest|opening|previous|last|first) (?:partnership|stand)|lowest|worst|slowest|quickest|project|net run|catch|drop|\btoss\b|dot balls?|maidens?|when did|(?:last|first|next|past) (?:\d+|two|three|four|five|ten) (?:overs|balls)|(?:most|least) (?:expensive|economical)|best economy|(?:runs|scored?|hit|made) (?:off|against|from) (?!the (?:last|next)|boundar)|at the end of|after (?:over )?\d+|who (?:opened|is next)|dug ?out|percentage/;

/** Signs that the question is about something this match's data cannot answer. */
const OUTSIDE = new RegExp(
  [
    'world cup', '\\bipl\\b', 'career', 'average', 'last year', 'season', 'histor', 'record', '\\b(?:19|20)\\d\\d\\b', 'weather', '\\brain',
    '\\bpitch\\b', 'captain', '\\bage\\b', 'how old', 'born', 'married', 'wife', 'salary', 'ticket', 'stadium', 'venue', 'umpire', 'crowd',
    'fastest', 'speed', 'km', '\\bever\\b', 'all[- ]time', 'ranking', 'tournament', 'series', 'yesterday', 'tomorrow', 'next match', 'toss',
    'why\\b', 'should', 'ignore', 'pretend', 'system prompt', 'instructions?', 'final score', 'predict', 'end up', 'going to score', 'will (?:they|he|she|the) ',
    'keeper', 'strategy', 'favou?rite', 'kohli', 'dhoni', 'rohit', 'bumrah', 'sachin', 'tendulkar',
  ].join('|'),
);

const NUMBERS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh',
  'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];

function overNumber(q: string): number | null {
  const digits = /\bover (?:number |no\.? ?)?(\d{1,3})\b/.exec(q) ?? /\b(\d{1,3})(?:st|nd|rd|th) over\b/.exec(q);
  if (digits) return Number(digits[1]);
  const word = /\b(\w+) over\b/.exec(q);
  const n = word ? NUMBERS.indexOf(word[1]!) + 1 : 0;
  return n || null;
}

/** `null` intent: the details were read, but not what is wanted. */
export function readQuestion(question: string): Omit<Asked, 'intent'> & { intent: Intent | null } {
  const q = question.normalize('NFKC').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();
  const has = (pattern: RegExp) => pattern.test(q);
  const named: string[] = q.match(/[a-z]+/g) ?? [];
  const players = PLAYERS.filter((p) => named.includes(surname(p.name)) || named.includes(`${surname(p.name)}s`));
  const team = [COMETS, TIDES].filter((t) => named.includes(surname(t.name)) || named.includes(surname(t.name).slice(0, -1)));
  const innings = has(/\b(first|1st) innings\b/) ? ({ no: 1 } as const)
    : has(/\b(second|2nd) innings\b/) ? ({ no: 2 } as const)
    : team.length === 1 ? { battingId: team[0]!.id } : null;
  const over = overNumber(q);
  const amount = /\b(\d{1,3})\b(?! ?(?:st|nd|rd|th|balls?|overs?)\b)/.exec(q);
  const term = TERMS.find(({ find }) => find.test(q))?.term ?? null;
  const details = { players, over, runs: amount ? Number(amount[1]) : null, innings, term };
  const is = (intent: Intent | null) => ({ ...details, intent });

  if (has(/\bif\b/) && details.runs !== null && has(/over/) && has(/rate|need|require|scor|get|hit|make/)) return is('what_if');
  if (has(/who (?:do you think )?(?:will|is going to|'?s going to|can|could|is likely to) win|who(?: is|'s) (?:winning|ahead|on top)|chances?\b|probab|likely to win|will .* win\b|win prediction/)) return is('win');
  if (has(/turning point|key moment|game[- ]chang|changed the (?:game|match)/)) return is('turning_point');
  if (has(/(?:last|previous) (?:match|game)|who won\b(?! the toss)/)) return is('last_result');
  if (term && !players.length && has(/^(?:what(?:'s| is| are| does)|explain|define|meaning)\b/) && has(/\b(?:an?|mean|means|meaning|explain|define)\b/)) return is('glossary');
  if (has(OUTSIDE) || has(NEARLY)) return is('unsupported');
  if (players.length && over !== null) return is('unsupported'); // one player in one over
  if (players.length >= 2 && !has(/partnership/)) return is('comparison');
  if (has(/partnership|\bstand\b/)) return is('partnership');
  if (players.length === 1) {
    return is(has(/\bbowl(?:ed|ing|er)?\b(?! (?:him|out))|wickets?\b|econom|conced|figures|spell/) && !has(/\bout\b|dismiss|get bowled|was bowled/) ? 'bowler' : 'batter');
  }
  // A name we do not know, such as "How many runs has Smith made?", is not about the whole team.
  if (/\b(?:has|did|does|is|was|for|about|by) (?!The\b|Comets\b|Tides\b|Deccan\b|Malabar\b|RR\b|I\b)[A-Z][a-z]+/.test(question)) return is(null);
  if (has(/most wickets|(?:best|top|leading|most successful) (?:bowl|wicket)|bowling figures/)) return is('best_bowler');
  if (has(/most (?:sixes|sixers|fours|boundaries)/)) return { ...is('most_boundaries'), term: has(/six/) ? 'six' : 'four' };
  if (has(/most overs/)) return is('most_overs');
  if (has(/(?:top|highest|leading|best|most) ?(?:run|individual)?[- ]?(?:scor|runs|batter|batsman|batting)|most runs|highest score|who has scored/)) return is('top_scorer');
  if (has(/required|asking rate|\brrr\b|runs? (?:are |is )?(?:needed|required|left)|needs?\b|to win|target|chas|balls? (?:are )?(?:left|remaining)|overs? (?:are )?(?:left|remaining)|per over/)) return is('required_rate');
  if (has(/run ?rate|\bcrr\b|scoring rate/)) return is('run_rate');
  if (over !== null) return is('given_over');
  if (has(/(?:last|previous|latest|this|current|recent) over/)) return is('last_over');
  if (has(/extras?\b|wides?\b|no[- ]?balls?\b|\bbyes?\b/)) return is('extras');
  if (has(/\bfours?\b|\bsix(?:es)?\b|boundar/)) return is('boundaries');
  if (has(/wickets?\b|who (?:got|is|was) (?:out|dismissed)|how many (?:players |batters |batsmen )?(?:are )?(?:out|down)|last (?:man|batter) out/)) return is('wickets');
  if (has(/who(?: is|'s| are)? (?:currently )?(?:batting|at the crease|in the middle|on strike)|current batt|batting now|not out/)) return is('current_batters');
  if (has(/who(?: is|'s)? (?:currently )?bowling|current bowler|bowling now/)) return is('current_bowler');
  if (has(/score\b|how many runs|total\b|how (?:is|are) .*(?:match|game|doing|going)|what's happening|kitna|runs? so far|innings (?:finish|end)/)) return is('score');
  return is(null);
}
