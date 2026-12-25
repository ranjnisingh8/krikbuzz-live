// Usage: npm run replay -- <folder of Cricsheet JSON files> [most matches to replay]
// The files are not part of this repository. Data: https://cricsheet.org (ODC-BY licence).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { replay, type CricsheetMatch } from './cricsheet.ts';

const [folder, limit = '1000'] = process.argv.slice(2);
if (!folder) throw new Error('Give the folder that holds the Cricsheet JSON files');
const totals = { replayed: 0, balls: 0, strikersChecked: 0, runOutsWithDeducedEnd: 0, matchesWithProblems: 0 };
const skipped: Record<string, number> = {};
const problems: string[] = [];

for (const file of readdirSync(folder).filter((f) => f.endsWith('.json')).sort().reverse()) {
  if (totals.replayed >= Number(limit)) break;
  const result = replay(JSON.parse(readFileSync(join(folder, file), 'utf8')) as CricsheetMatch);
  if ('skipped' in result) {
    skipped[result.skipped] = (skipped[result.skipped] ?? 0) + 1;
    continue;
  }
  totals.replayed++;
  totals.balls += result.balls;
  totals.strikersChecked += result.strikersChecked;
  totals.runOutsWithDeducedEnd += result.runOuts;
  if (result.problems.length) totals.matchesWithProblems++;
  problems.push(...result.problems.map((p) => `${file}: ${p}`));
}
console.log({ ...totals, skipped, problems: problems.length });
for (const p of problems.slice(0, 40)) console.log(p);
if (problems.length || totals.replayed < 200) process.exitCode = 1;
