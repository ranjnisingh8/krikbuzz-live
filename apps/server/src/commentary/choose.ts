import { BANK, MOMENTS } from './bank.ts';
import { type BallFacts, classify, fill, momentOf, slots } from './facts.ts';

const REMEMBER = 30;

export interface ChosenLine {
  id: string;
  text: string;
}

/** Picks a line for each ball, avoiding the last 30 used. Null only if the bank is broken. */
export function createChooser(random: () => number = Math.random) {
  const recent: string[] = [];
  return (f: BallFacts): ChosenLine | null => {
    const values = slots(f);
    const usable = (group: string, lines: readonly string[]) =>
      lines.flatMap((line, i) => {
        const text = fill(line, values);
        return text ? [{ id: `${group}/${i + 1}`, text }] : [];
      });
    const moment = momentOf(f);
    const type = classify(f);
    let options = moment ? usable(`moment:${moment}`, MOMENTS[moment]) : [];
    if (!options.length) options = usable(type, BANK[type] ?? []);
    if (!options.length) return null;
    const fresh = options.filter((o) => !recent.includes(o.id));
    // All used recently: take the one used longest ago.
    const chosen = fresh.length
      ? fresh[Math.floor(random() * fresh.length)]!
      : options.reduce((a, b) => (recent.lastIndexOf(a.id) < recent.lastIndexOf(b.id) ? a : b));
    recent.push(chosen.id);
    if (recent.length > REMEMBER) recent.shift();
    return chosen;
  };
}
