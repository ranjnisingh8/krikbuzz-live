// Calculates each answer from the match's stored balls. Text holds {{facts}}, which are filled
// in only after any model has had its say, so a model never sees a value.
import type { Ball } from '@krikbuzz/contract';
import { runRate } from '@krikbuzz/engine';
import { person } from '../match/view.ts';
import { batting, type Batting, bowling, type Bowling, count, type Innings, type MatchData, overs } from './data.ts';
import { type Asked, GLOSSARY, type Player } from './question.ts';

export interface Answer {
  kind: 'answered' | 'estimate' | 'refused';
  text: string;
  facts: Record<string, string>;
  evidence: number[];
  /** What each fact is, if a model may put this answer in its own words. */
  about?: Record<string, string>;
}

const SUGGEST = 'Try "Who is the top scorer?", "What is the required rate?" or a player\'s name.';
export const NOT_COVERED = `I can only answer from this match's scores, and they do not cover that. ${SUGGEST}`;

const refuse = (text: string, facts: Record<string, string> = {}): Answer => ({ kind: 'refused', text, facts, evidence: [] });
const say = (text: string, facts: Record<string, string>, evidence: number[] = [], about?: Record<string, string>): Answer => ({
  kind: 'answered', text, facts, evidence: evidence.slice(-20), ...(about && { about }),
});
const list = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);

const scoreOf = (i: Innings) => `${i.runs}/${i.wickets}`;
export const battingLine = (b: Batting) => `${b.name} ${b.runs} off ${count(b.balls, 'ball')}`;
export const bowlingLine = (b: Bowling) => `${b.name} ${b.wickets}/${b.runs} in ${overs(b.legalBalls)} overs`;
const fullBatting = (b: Batting) =>
  `${battingLine(b)}, with ${count(b.fours, 'four')} and ${count(b.sixes, 'six', 'sixes')}, ${b.out ? 'out' : 'not out'}`;

export function howOut(ball: Ball): string {
  const w = ball.wicket!;
  const how = {
    bowled: 'bowled by', caught: 'caught off', lbw: 'lbw to', stumped: 'stumped off', hit_wicket: 'hit wicket off', run_out: 'run out',
  }[w.kind];
  return w.kind === 'run_out' ? how : `${how} ${ball.bowler.name}`;
}

export const topScorers = (lines: Batting[]) => lines.filter((b) => b.runs === Math.max(...lines.map((l) => l.runs)));
export function bestBowlers(lines: Bowling[]): Bowling[] {
  const wickets = Math.max(...lines.map((b) => b.wickets));
  const most = lines.filter((b) => b.wickets === wickets);
  return most.filter((b) => b.runs === Math.min(...most.map((m) => m.runs)));
}

export function answer(asked: Asked, match: MatchData): Answer {
  const { intent, players } = asked;
  if (intent === 'glossary') return asked.term ? say(GLOSSARY[asked.term]!, {}) : refuse(NOT_COVERED);
  if (intent === 'unsupported') return refuse(NOT_COVERED);
  if (intent === 'last_result') {
    return match.lastResult
      ? say('In the previous match, {{result}}.', { result: match.lastResult })
      : refuse('This is the first match here, so there is no earlier result.');
  }

  const played = match.innings.filter((i) => i.balls.length);
  const now = played.at(-1);
  if (!now) {
    return match.lastResult
      ? say('No ball has been bowled in this match yet. In the previous match, {{result}}.', { result: match.lastResult })
      : say('No ball has been bowled in this match yet.', {});
  }

  const wanted = asked.innings;
  const chosen = wanted && match.innings.find((i) => ('no' in wanted ? i.no === wanted.no : i.battingId === wanted.battingId));
  if (chosen && !chosen.balls.length) return say('{{team}} have not batted yet in this match.', { team: chosen.batting });
  const one = chosen || now;
  const some = chosen ? [chosen] : played;
  const lastSeqs = (balls: Ball[], n = 6) => balls.slice(-n).map((b) => b.seq);

  switch (intent) {
    case 'score': {
      const text = one.done ? '{{team}} finished on {{score}} in {{overs}} overs.' : '{{team}} are {{score}} after {{overs}} overs.';
      const facts: Record<string, string> = { team: one.batting, score: scoreOf(one), overs: overs(one.legalBalls) };
      if (one.done || one.target === null) return say(text, facts, lastSeqs(one.balls, 1));
      return say(`${text.slice(0, -1)}, chasing {{target}}.`, { ...facts, target: String(one.target) }, lastSeqs(one.balls, 1));
    }
    case 'top_scorer': {
      const all = some.flatMap((i) => batting(i));
      const top = topScorers(all);
      if (!top[0]?.runs) return say('Nobody has scored a run off the bat yet.', {});
      const names = list(top.map((b) => battingLine(b)));
      return say(top.length > 1 ? 'The top scorers are level: {{names}}.' : 'The top scorer is {{names}}.', { names }, top.flatMap((b) => b.seqs));
    }
    case 'batter':
    case 'bowler':
      return players[0] ? aboutPlayer(players[0], intent, played) : refuse(NOT_COVERED);
    case 'comparison': {
      if (players.length < 2) return refuse(NOT_COVERED);
      const [a, b] = players.slice(0, 2).map((p) => describe(p, played)) as [Described, Described];
      return say('In this match: {{first}}; {{second}}.', { first: a.text, second: b.text }, [...a.seqs, ...b.seqs].sort((x, y) => x - y), {
        first: "the first player's name and complete figures", second: "the second player's name and complete figures",
      });
    }
    case 'current_batters': {
      const pair = atCrease(now);
      if (!pair) return say('The innings of {{team}} is over, so nobody is batting right now.', { team: now.batting });
      const [striker, other] = pair;
      return say('At the crease: {{striker}}, on strike, and {{other}}.', { striker: battingLine(striker), other: battingLine(other) }, [...striker.seqs, ...other.seqs].sort((x, y) => x - y));
    }
    case 'current_bowler': {
      const last = now.balls.at(-1)!;
      const line = bowling(now).find((b) => b.id === last.bowler.id)!;
      const over = !now.done && last.score.legalBalls % 6 === 0 && last.isLegal;
      return say(over || now.done ? 'The last over was bowled by {{bowler}}.' : 'Bowling now: {{bowler}}.', { bowler: bowlingLine(line) }, line.seqs);
    }
    case 'best_bowler': {
      const best = bestBowlers(some.flatMap((i) => bowling(i)));
      if (!best[0]!.wickets) return say('No bowler has taken a wicket yet.', {});
      const names = list(best.map(bowlingLine));
      return say(best.length > 1 ? 'The best figures are shared: {{names}}.' : 'The best bowling so far is {{names}}.', { names }, best.flatMap((b) => b.wicketSeqs));
    }
    case 'most_overs': {
      const all = some.flatMap((i) => bowling(i));
      const most = all.filter((b) => b.legalBalls === Math.max(...all.map((x) => x.legalBalls)));
      return say('Most overs bowled: {{names}}.', { names: list(most.map((b) => `${b.name} with ${overs(b.legalBalls)}`)) }, most.flatMap((b) => b.seqs));
    }
    case 'run_rate':
      return say('{{team}} {{verb}} at {{rate}} runs an over: {{score}} in {{overs}} overs.', {
        team: one.batting, verb: one.done ? 'scored' : 'are scoring', rate: runRate(one.runs, one.legalBalls).toFixed(2), score: scoreOf(one), overs: overs(one.legalBalls),
      }, lastSeqs(one.balls, 1));
    case 'required_rate': {
      const chase = chaseOf(now);
      if (!chase) return noChase(match, now);
      return say('{{team}} need {{runs}} from {{balls}}, which is {{rate}} an over. The target is {{target}}.', {
        team: now.batting, runs: count(chase.need, 'run'), balls: count(chase.balls, 'ball'), rate: runRate(chase.need, chase.balls).toFixed(2), target: String(now.target),
      }, lastSeqs(now.balls, 1));
    }
    case 'what_if': {
      const chase = chaseOf(now);
      if (!chase) return noChase(match, now);
      if (asked.runs === null) return refuse(NOT_COVERED);
      const facts = { runs: count(asked.runs, 'run'), team: now.batting };
      if (asked.runs >= chase.need) return say('{{runs}} would win it: {{team}} need only {{need}}.', { ...facts, need: String(chase.need) }, lastSeqs(now.balls, 1));
      const balls = chase.balls - 6;
      const need = chase.need - asked.runs;
      if (balls <= 0) return say('{{runs}} from the balls that remain would leave {{team}} short: they need {{need}}.', { ...facts, need: String(chase.need) }, lastSeqs(now.balls, 1));
      return say('With {{runs}} from the next six balls, {{team}} would need {{need}} from {{balls}}, which is {{rate}} an over.', {
        ...facts, need: count(need, 'run'), balls: count(balls, 'ball'), rate: runRate(need, balls).toFixed(2),
      }, lastSeqs(now.balls, 1));
    }
    case 'wickets': {
      const parts = some.map((i) => `${i.batting} have lost ${count(i.wickets, 'wicket')}`);
      const falls = some.flatMap((i) => i.balls.filter((b) => b.wicket));
      const last = falls.at(-1);
      if (!last) return say('{{parts}}.', { parts: list(parts) });
      return say('{{parts}}. The latest was {{player}}, {{how}}.', { parts: list(parts), player: last.wicket!.playerOut.name, how: howOut(last) }, falls.map((b) => b.seq));
    }
    case 'partnership': {
      const pair = atCrease(now);
      if (!pair) return say('The innings of {{team}} is over, so there is no current partnership.', { team: now.batting });
      const since = now.balls.slice(now.balls.findLastIndex((b) => b.wicket) + 1);
      const runs = since.reduce((sum, b) => sum + b.runs.total, 0);
      return say('{{names}} have put on {{stand}} together.', {
        names: `${pair[0].name} and ${pair[1].name}`, stand: `${count(runs, 'run')} from ${count(since.filter((b) => !b.extras.wide).length, 'ball')}`,
      }, since.map((b) => b.seq), { names: 'the names of both batters', stand: 'runs added together and balls taken' });
    }
    case 'last_over': {
      const last = one.balls.at(-1)!;
      const complete = one.done || (last.isLegal && last.ballInOver === 6);
      return overAnswer(one, complete ? last.over : Math.max(0, last.over - 1), false);
    }
    case 'given_over':
      if (asked.over === null || asked.over < 1 || asked.over > 20) return refuse('Each side bats for at most 20 overs, numbered 1 to 20.');
      return overAnswer(one, asked.over - 1, true);
    case 'extras': {
      const parts = some.map((i) => {
        const sum = (kind: 'wide' | 'noBall' | 'bye' | 'legBye') => i.balls.reduce((n, b) => n + b.extras[kind], 0);
        const [w, n, b, l] = [sum('wide'), sum('noBall'), sum('bye'), sum('legBye')];
        return `${i.batting} have received ${count(w + n + b + l, 'extra')} (${w} from wides, ${n} from no-balls, ${b} byes, ${l} leg-byes)`;
      });
      return say('{{parts}}.', { parts: list(parts) }, some.flatMap((i) => i.balls.filter((b) => b.runs.extras).map((b) => b.seq)));
    }
    case 'boundaries': {
      const parts = some.map((i) => {
        const lines = batting(i);
        return `${i.batting} have hit ${count(lines.reduce((n, b) => n + b.fours, 0), 'four')} and ${count(lines.reduce((n, b) => n + b.sixes, 0), 'six', 'sixes')}`;
      });
      return say('{{parts}}.', { parts: list(parts) }, some.flatMap((i) => i.balls.filter((b) => b.boundary && b.runs.batter).map((b) => b.seq)));
    }
    case 'most_boundaries': {
      const kind = asked.term === 'four' ? 'fours' : 'sixes';
      const all = some.flatMap((i) => batting(i));
      const most = Math.max(...all.map((b) => b[kind]));
      if (!most) return say(`Nobody has hit any ${kind} yet.`, {});
      const top = all.filter((b) => b[kind] === most);
      const number = kind === 'fours' ? count(most, 'four') : count(most, 'six', 'sixes');
      return say(`Most ${kind}: {{names}} with {{number}}.`, { names: list(top.map((b) => b.name)), number }, top.flatMap((b) => b.seqs));
    }
    // Both arrive with the Pulse, in build step 9.
    case 'win': {
      const chase = chaseOf(now);
      return chase
        ? refuse('I do not give a win estimate yet. What is certain: {{team}} need {{runs}} from {{balls}}, with {{wickets}} in hand.', {
            team: now.batting, runs: count(chase.need, 'run'), balls: count(chase.balls, 'ball'), wickets: count(10 - now.wickets, 'wicket'),
          })
        : refuse('I do not give a win estimate yet. What is certain: {{team}} are {{score}} after {{overs}} overs.', { team: now.batting, score: scoreOf(now), overs: overs(now.legalBalls) });
    }
    case 'turning_point':
      return refuse(`I cannot measure turning points yet. ${SUGGEST}`);
  }
}

const chaseOf = (now: Innings) =>
  now.target === null || now.done ? null : { need: now.target - now.runs, balls: 120 - now.legalBalls };

function noChase(match: MatchData, now: Innings): Answer {
  const target = match.innings[1]!.target;
  if (target !== null) {
    return say('{{team}} need {{target}} to win from 20 overs. Their innings has not started.', { team: match.innings[1]!.batting, target: count(target, 'run') });
  }
  return say('There is no target yet: {{team}} are still batting first, on {{score}} after {{overs}} overs.', {
    team: now.batting, score: scoreOf(now), overs: overs(now.legalBalls),
  });
}

/** The two batters in now, striker first. Null once the innings is over. */
function atCrease(now: Innings): [Batting, Batting] | null {
  if (now.done || !now.state) return null;
  const lines = batting(now);
  // A batter who has just come in has no line yet.
  const find = (id: string): Batting =>
    lines.find((b) => b.id === id) ?? { ...person(id), runs: 0, balls: 0, fours: 0, sixes: 0, out: null, seqs: [] };
  return [find(now.state.striker), find(now.state.nonStriker)];
}

interface Described {
  text: string;
  seqs: number[];
}
function describe(player: Player, played: Innings[]): Described {
  const bat = played.flatMap((i) => batting(i)).find((b) => b.id === player.id);
  const bowl = played.flatMap((i) => bowling(i)).find((b) => b.id === player.id);
  const text = [bat && fullBatting(bat), bowl && (bat ? `bowling ${bowl.wickets}/${bowl.runs} in ${overs(bowl.legalBalls)} overs` : bowlingLine(bowl))]
    .filter(Boolean).join(', and ');
  return { text: text || `${player.name} has not batted or bowled yet`, seqs: [...(bat?.seqs ?? []), ...(bowl?.wicketSeqs ?? [])] };
}

function aboutPlayer(player: Player, role: 'batter' | 'bowler', played: Innings[]): Answer {
  const bat = played.flatMap((i) => batting(i)).find((b) => b.id === player.id);
  const bowl = played.flatMap((i) => bowling(i)).find((b) => b.id === player.id);
  if (bowl && (role === 'bowler' || !bat)) {
    return say('In this match, {{figures}}, an economy of {{economy}}.', {
      figures: bowlingLine(bowl), economy: runRate(bowl.runs, bowl.legalBalls).toFixed(2),
    }, bowl.seqs, { figures: "the bowler's name and complete figures", economy: 'the economy rate, a number' });
  }
  if (!bat) return say('{{name}} has not batted or bowled yet in this match.', { name: player.name });
  const facts: Record<string, string> = { figures: fullBatting(bat).replace(/, (?:not )?out$/, '') };
  const about: Record<string, string> = { figures: "the batter's name, runs, balls, fours and sixes" };
  let text = 'In this match, {{figures}}';
  if (bat.balls) {
    text += ', a strike rate of {{rate}}';
    facts.rate = ((bat.runs * 100) / bat.balls).toFixed(1);
    about.rate = 'the strike rate, a number';
  }
  text += '. {{status}}.';
  facts.status = bat.out ? `Out: ${howOut(bat.out)}` : 'Not out';
  about.status = 'whether the batter is out, and how; must stand as its own sentence';
  const note = role === 'bowler' ? ' No overs bowled by this player.' : '';
  return say(text + note, facts, bat.seqs, note ? undefined : about);
}

function overAnswer(innings: Innings, index: number, given: boolean): Answer {
  const balls = innings.balls.filter((b) => b.over === index);
  const number = String(index + 1);
  if (!balls.length) return say('Over {{number}} of the {{team}} innings {{status}}.', { number, team: innings.batting, status: innings.done ? 'was never bowled' : 'has not been bowled yet' });
  const wickets = balls.filter((b) => b.wicket).length;
  const running = !innings.done && !(balls.at(-1)!.isLegal && balls.at(-1)!.ballInOver === 6);
  return say(`${given ? 'Over {{number}}' : running ? 'The current over, number {{number}},' : 'The last completed over, number {{number}},'} for {{team}}: {{runs}} and {{wickets}}, bowled by {{bowler}}${running ? ', still in progress' : ''}.`, {
    number, team: innings.batting, runs: count(balls.reduce((n, b) => n + b.runs.total, 0), 'run'), wickets: count(wickets, 'wicket'), bowler: balls[0]!.bowler.name,
  }, balls.map((b) => b.seq));
}

export const fillFacts = (text: string, facts: Record<string, string>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => facts[name] ?? '');
