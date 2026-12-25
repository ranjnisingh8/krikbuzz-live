// Plain text for a ball, stated only from its facts. This is the emergency layer of SPEC
// section 7. Until the AI-written bank exists (build step 5) it is the only one.
import type { BallResult } from '@krikbuzz/engine';
import { person } from './view.ts';

const surname = (id: string) => person(id).name.split(' ').at(-1)!;
const runs = (n: number) => (n === 1 ? '1 run' : `${n} runs`);

export function templateLine(b: BallResult): string {
  const batter = surname(b.striker);
  const bowler = surname(b.bowler);
  if (b.wicket) {
    const how = {
      bowled: `bowled by ${bowler}`,
      caught: `caught off ${bowler}`,
      lbw: `lbw to ${bowler}`,
      stumped: `stumped off ${bowler}`,
      hit_wicket: `hit wicket, bowled ${bowler}`,
      run_out: 'run out',
    }[b.wicket.kind];
    const scored = b.total ? ` ${runs(b.total)} added.` : '';
    return `Wicket! ${surname(b.wicket.playerOut)} is ${how}.${scored}`;
  }
  if (b.delivery === 'wide') return `Wide from ${bowler}, ${runs(b.total)}.`;
  if (b.delivery === 'noball') return `No-ball from ${bowler}, ${runs(b.total)}. Free hit to follow.`;
  if (b.byes) return `${runs(b.byes)} in byes.`;
  if (b.legByes) return `${runs(b.legByes)} in leg-byes.`;
  if (b.boundary === 6) return `Six! ${batter} clears the rope off ${bowler}.`;
  if (b.boundary === 4) return `Four! ${batter} finds the boundary off ${bowler}.`;
  if (b.runsBat) return `${batter} takes ${runs(b.runsBat)} off ${bowler}.`;
  return `No run. ${bowler} to ${batter}.`;
}
