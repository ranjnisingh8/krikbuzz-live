// The true values for the question set, by SQL from the stored balls. Deliberately shares no
// code with the server's own calculation.
import type { Db } from '../src/db.ts';
import type { Numbers } from './questions.ts';

export async function numbers(db: Db): Promise<Numbers> {
  const q = async (sql: string) => (await db.query(`WITH inn AS (
      SELECT i.*, t.name AS team FROM innings i JOIN matches m ON m.id = i.match_id AND m.current_round = i.round_no JOIN teams t ON t.id = i.batting_team_id
    ), b AS (
      SELECT b.*, inn.innings_no, o.over_no, b.runs_bat + b.ex_wide + b.ex_noball + b.ex_bye + b.ex_legbye AS total
      FROM balls b JOIN inn ON inn.id = b.innings_id JOIN overs o ON o.id = b.over_id
    ) ${sql}`)).rows;
  const surname = (name: string) => name.split(' ')[1]!;
  const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  const over = (legal: number) => `${Math.floor(legal / 6)}.${legal % 6}`;

  const innings = await q(`SELECT innings_no, team, target, coalesce((SELECT sum(total) FROM b WHERE b.innings_no = inn.innings_no), 0) AS runs,
    (SELECT count(*) FROM b WHERE b.innings_no = inn.innings_no AND wicket_kind IS NOT NULL) AS wickets,
    (SELECT count(*) FROM b WHERE b.innings_no = inn.innings_no AND delivery = 'legal') AS legal FROM inn ORDER BY 1`);
  const bat = await q(`SELECT p.name, b.innings_no, sum(runs_bat) AS runs, count(*) FILTER (WHERE delivery <> 'wide') AS balls
    FROM b JOIN players p ON p.id = striker_id GROUP BY 1, 2 ORDER BY runs DESC`);
  const bowl = await q(`SELECT p.name, sum(runs_bat + ex_wide + ex_noball) AS runs, count(*) FILTER (WHERE delivery = 'legal') AS legal,
    count(*) FILTER (WHERE wicket_kind <> 'run_out') AS wickets FROM b JOIN players p ON p.id = bowler_id GROUP BY 1 ORDER BY wickets DESC, runs`);
  const two = async (what: string) => {
    const rows = await q(`SELECT innings_no, ${what} AS n FROM b GROUP BY 1 ORDER BY 1`);
    return [Number(rows[0].n), Number(rows[1].n)] as [number, number];
  };
  const [last] = await q('SELECT * FROM b ORDER BY seq DESC LIMIT 1');
  const [out] = await q('SELECT p.name FROM b JOIN players p ON p.id = player_out_id ORDER BY seq DESC LIMIT 1');
  const crease = await q(`SELECT p.name FROM inn JOIN players p ON p.id IN (state->>'striker', state->>'nonStriker') WHERE innings_no = 2`);
  const [stand] = await q(`SELECT coalesce(sum(total), 0) AS runs, count(*) FILTER (WHERE delivery <> 'wide') AS balls FROM b
    WHERE innings_no = 2 AND seq > (SELECT max(seq) FROM b WHERE innings_no = 2 AND wicket_kind IS NOT NULL)`);
  const overRuns = async (n: number) => Number((await q(`SELECT sum(total) AS n FROM b WHERE innings_no = 2 AND over_no = ${n}`))[0].n);

  const [first, second] = innings;
  const need = second.target - Number(second.runs);
  const ballsLeft = 120 - Number(second.legal);
  const rate = (runs: number, balls: number) => (Math.round((runs * 600) / balls) / 100).toFixed(2);
  const line = (b: any) => `${b.name} ${b.runs} off ${plural(Number(b.balls), 'ball')}`;
  const figures = (b: any) => `${b.name} ${b.wickets}/${b.runs} in ${over(Number(b.legal))} overs`;
  const lines = Object.fromEntries(['Rao', 'Kulkarni', 'Thampan', 'Koya'].map((n) => [n, `${n} has not batted`]));
  return {
    team: [first.team, second.team], score: [`${first.runs}/${first.wickets}`, `${second.runs}/${second.wickets}`], overs: over(Number(second.legal)),
    bat: { ...lines, ...Object.fromEntries(bat.map((b) => [surname(b.name), line(b)])) },
    bowl: Object.fromEntries(['Kurup', 'Yadgir'].map((n) => [n, `${n} `]).concat(bowl.map((b) => [surname(b.name), figures(b)]))),
    top: line(bat[0]), topFirst: line(bat.find((b) => b.innings_no === 1)), bestBowler: figures(bowl[0]),
    need, ballsLeft, target: second.target, rrr: rate(need, ballsLeft), crr: rate(Number(second.runs), Number(second.legal)), whatIf15: rate(need - 15, ballsLeft - 6),
    crease: crease.map((c) => c.name), stand: `${plural(Number(stand.runs), 'run')} from ${plural(Number(stand.balls), 'ball')}`,
    over5: await overRuns(4), lastOver: await overRuns(last.over_no - 1),
    fours: await two('count(*) FILTER (WHERE boundary = 4 AND runs_bat = 4)'), sixes: await two('count(*) FILTER (WHERE boundary = 6)'),
    extras: await two('sum(ex_wide + ex_noball + ex_bye + ex_legbye)'), wickets: [Number(first.wickets), Number(second.wickets)], lastOut: out.name,
    bowlerNow: bowl.find((b) => b.name === (NAMES.get(last.bowler_id) ?? ''))?.name ?? '', mostOvers: [...bowl].sort((a, b) => b.legal - a.legal)[0].name,
    mostSixes: Number((await q('SELECT count(*) AS n FROM b WHERE boundary = 6 GROUP BY striker_id ORDER BY 1 DESC LIMIT 1'))[0]?.n ?? 0),
  };
}
const NAMES = new Map<string, string>();
/** Player names by ID, read once. */
export async function loadNames(db: Db) {
  for (const p of (await db.query('SELECT id, name FROM players')).rows) NAMES.set(p.id, p.name);
}
