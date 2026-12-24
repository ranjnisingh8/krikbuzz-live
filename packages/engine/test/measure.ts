// Prints simulator statistics to compare with the targets in SPEC section 5.
// Usage: npx tsx packages/engine/test/measure.ts [matches] [firstSeed]
import { measure } from './statistics.ts';

const started = Date.now();
console.log(measure(Number(process.argv[2] ?? 20_000), Number(process.argv[3] ?? 1)));
console.log(`${((Date.now() - started) / 1000).toFixed(1)} s`);
