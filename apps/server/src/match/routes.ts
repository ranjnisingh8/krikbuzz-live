import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { ballsQuery, scorecardQuery, simulateRequest } from '@krikbuzz/contract';
import { Router } from 'express';
import type { Guards } from '../auth/middleware.ts';
import type { Db } from '../db.ts';
import { ApiError, parseBody } from '../http/errors.ts';
import { matchNotFound, requireMatch } from './middleware.ts';
import type { BallStore } from './store.ts';
import { scoreView } from './view.ts';
import { scorecard } from './scorecard.ts';
import { simulate } from './writer.ts';

export interface MatchDeps {
  db: Db;
  guards: Guards;
  balls: BallStore;
  /** Tells every instance that a match has new balls. */
  announce(matchId: string): void;
}

export function matchRoutes({ db, guards, balls, announce }: MatchDeps): Router {
  const router = Router();

  router.get('/matches', async (_req, res) => {
    const { rows } = await db.query(`
      SELECT m.id, m.title, m.status, m.last_seq, m.current_round,
        json_build_array(json_build_object('id', a.id, 'name', a.name),
                         json_build_object('id', b.id, 'name', b.name)) AS teams,
        coalesce((SELECT min(b.seq) FROM innings r JOIN balls b ON b.innings_id = r.id
          WHERE r.match_id = m.id AND r.round_no = m.current_round), m.last_seq + 1) AS round_start,
        i.innings_no, i.batting_team_id, i.runs, i.wickets, i.legal_balls, i.target, p.next
      FROM matches m
      JOIN teams a ON a.id = m.team_a_id
      JOIN teams b ON b.id = m.team_b_id
      CROSS JOIN LATERAL (
        SELECT * FROM innings WHERE match_id = m.id AND round_no = m.current_round
        ORDER BY status = 'completed', innings_no LIMIT 1
      ) i
      LEFT JOIN LATERAL (
        SELECT json_build_object('round', x.round_no, 'innings', x.innings_no, 'over', o.over_no) AS next
        FROM innings x JOIN overs o ON o.innings_id = x.id
        WHERE x.match_id = m.id AND x.round_no >= m.current_round AND o.status = 'open'
        ORDER BY x.round_no, x.innings_no, o.over_no LIMIT 1
      ) p ON true
      ORDER BY m.id`);
    res.json({
      matches: rows.map((m) => ({
        id: m.id,
        title: m.title,
        status: m.status,
        round: m.current_round,
        innings: m.innings_no,
        teams: m.teams,
        battingTeamId: m.batting_team_id,
        score: scoreView(m.runs, m.wickets, m.legal_balls, m.target),
        lastSeq: m.last_seq,
        roundStartSeq: m.round_start,
        nextPrediction: m.next ?? null,
      })),
    });
  });

  router.get('/matches/:id/balls', async (req, res) => {
    const matchId = req.params.id;
    // One consistent end point: balls bowled while we send belong to the next request.
    const last = await balls.lastSeq(matchId);
    if (last === null) throw matchNotFound();
    const { since, limit } = parseBody(ballsQuery, req.query);
    const end = Math.min(last, since + (limit ?? Infinity));

    async function* body() {
      let sent = since;
      yield '{"balls":[';
      while (sent < end) {
        const next = (await balls.some(matchId, sent)).filter((b) => b.seq <= end);
        // An error here cuts the connection, so a partial list can never look complete.
        if (!next.length) throw new Error(`Match ${matchId}: no balls after ${sent}, expected ${end}`);
        yield (sent === since ? '' : ',') + next.map((b) => b.json).join(',');
        sent = next.at(-1)!.seq;
      }
      yield limit === undefined ? ']}' : `],"nextSince":${sent}}`;
    }
    res.type('json').set({ 'Cache-Control': 'no-store', Vary: 'Accept-Encoding' });
    const source = Readable.from(body(), { objectMode: false });
    try {
      if (req.acceptsEncodings('gzip', 'identity') === 'gzip') {
        res.set('Content-Encoding', 'gzip');
        await pipeline(source, createGzip({ level: 1 }), res);
      } else {
        await pipeline(source, res);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') throw error;
      // Otherwise the client simply went away.
    }
  });

  router.get('/matches/:id/scorecard', requireMatch(balls), async (req, res) => {
    const { round, innings } = parseBody(scorecardQuery, req.query);
    const card = await scorecard(db, req.params.id as string, round, innings);
    if (!card) throw new ApiError('NOT_FOUND', 'There is no such innings.');
    res.json(card);
  });

  router.post('/matches/:id/simulate', ...guards.requireAdmin, requireMatch(balls), async (req, res) => {
    const matchId = req.params.id as string;
    const { balls: count, scenario } = parseBody(simulateRequest, req.body);
    const { first, last } = await simulate(db, matchId, count, scenario);
    announce(matchId);
    const stored = await balls.read(matchId, first - 1, last - first + 1);
    res.type('json').send(`{"balls":[${stored.map((b) => b.json).join(',')}],"lastSeq":${last}}`);
  });

  return router;
}
