import { leaderboardQuery, predictionRequest } from '@krikbuzz/contract';
import { Router } from 'express';
import { currentUser, type Guards } from '../auth/middleware.ts';
import type { Db } from '../db.ts';
import { parseBody } from '../http/errors.ts';
import { requireMatch } from '../match/middleware.ts';
import type { BallStore } from '../match/store.ts';
import { leaderboard } from './leaderboard.ts';
import { myPredictions, predict } from './predictions.ts';

export function playRoutes({ db, guards, balls }: { db: Db; guards: Guards; balls: BallStore }): Router {
  const router = Router();
  const match = requireMatch(balls);

  router.post('/matches/:id/predictions', guards.requireUser, match, async (req, res) => {
    const input = parseBody(predictionRequest, req.body);
    const prediction = await predict(db, req.params.id as string, currentUser(req).id, input);
    res.status(201).json({ prediction });
  });
  router.get('/me/predictions', guards.requireUser, async (req, res) => {
    res.json({ predictions: await myPredictions(db, currentUser(req).id) });
  });
  router.get('/matches/:id/leaderboard', match, async (req, res) => {
    const { scope } = parseBody(leaderboardQuery, req.query);
    res.json({ leaderboard: await leaderboard(db, req.params.id as string, scope) });
  });
  return router;
}
