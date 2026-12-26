// Batting and bowling figures, calculated from balls. Used by Ask, the summaries and the web
// app, so that all three always agree.
import type { Ball } from './index.ts';

export interface Batting {
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  /** The ball that got this batter out. */
  out: Ball | null;
  seqs: number[];
}
export interface Bowling {
  id: string;
  name: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  wides: number;
  noBalls: number;
  seqs: number[];
  wicketSeqs: number[];
}

/** Batting figures of one innings, in order of appearance. */
export function battingFigures(balls: Ball[]): Batting[] {
  const all = new Map<string, Batting>();
  const get = (p: { id: string; name: string }) => {
    let line = all.get(p.id);
    if (!line) all.set(p.id, (line = { id: p.id, name: p.name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null, seqs: [] }));
    return line;
  };
  for (const b of balls) {
    const line = get(b.batter);
    get(b.nonStriker);
    line.runs += b.runs.batter;
    if (!b.extras.wide) line.balls++;
    if (b.boundary === 4 && b.runs.batter === 4) line.fours++;
    if (b.boundary === 6 && b.runs.batter === 6) line.sixes++;
    if (b.runs.batter) line.seqs.push(b.seq);
    if (b.wicket) {
      const out = get(b.wicket.playerOut);
      out.out = b;
      out.seqs.push(b.seq);
    }
  }
  return [...all.values()];
}

/** Bowling figures of one innings, in order of appearance. Byes and leg-byes are not the bowler's. */
export function bowlingFigures(balls: Ball[]): Bowling[] {
  const all = new Map<string, Bowling>();
  for (const b of balls) {
    let line = all.get(b.bowler.id);
    if (!line) {
      line = { id: b.bowler.id, name: b.bowler.name, legalBalls: 0, runs: 0, wickets: 0, wides: 0, noBalls: 0, seqs: [], wicketSeqs: [] };
      all.set(b.bowler.id, line);
    }
    if (b.isLegal) line.legalBalls++;
    line.runs += b.runs.batter + b.extras.wide + b.extras.noBall;
    line.wides += b.extras.wide;
    line.noBalls += b.extras.noBall;
    line.seqs.push(b.seq);
    if (b.wicket?.creditedToBowler) {
      line.wickets++;
      line.wicketSeqs.push(b.seq);
    }
  }
  return [...all.values()];
}
