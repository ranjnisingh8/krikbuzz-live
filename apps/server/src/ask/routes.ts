import { askRequest } from '@krikbuzz/contract';
import { Router } from 'express';
import type { Model } from '../ai/model.ts';
import { currentUser, type Guards } from '../auth/middleware.ts';
import type { Db } from '../db.ts';
import { parseBody } from '../http/errors.ts';
import { matchNotFound } from '../match/middleware.ts';
import type { BallStore } from '../match/store.ts';
import { createAsk } from './service.ts';

export function askRoutes(deps: { db: Db; guards: Guards; balls: BallStore; models: Model[] }): Router {
  const router = Router();
  const ask = createAsk(deps.db, deps.models);
  router.post('/matches/:id/ask', deps.guards.requireUser, async (req, res) => {
    const matchId = req.params.id as string;
    const lastSeq = await deps.balls.lastSeq(matchId);
    if (lastSeq === null) throw matchNotFound();
    const { question } = parseBody(askRequest, req.body);
    res.json(await ask(matchId, lastSeq, currentUser(req).id, question));
  });
  return router;
}
