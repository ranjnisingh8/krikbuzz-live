import { chatHistoryQuery, chatRequest } from '@krikbuzz/contract';
import { Router } from 'express';
import { currentUser, type Guards } from '../auth/middleware.ts';
import type { Db } from '../db.ts';
import { ApiError, parseBody } from '../http/errors.ts';
import { requireMatch } from '../match/middleware.ts';
import type { BallStore } from '../match/store.ts';
import type { Moderator } from '../moderation/moderate.ts';
import { addMessage, history, useAllowance } from './messages.ts';

export interface ChatDeps {
  db: Db;
  guards: Guards;
  balls: BallStore;
  moderate: Moderator;
  announce(matchId: string): void;
}

export function chatRoutes({ db, guards, balls, moderate, announce }: ChatDeps): Router {
  const router = Router();
  const match = requireMatch(balls);

  router.post('/matches/:id/chat', guards.requireUser, match, async (req, res) => {
    const matchId = req.params.id as string;
    const userId = currentUser(req).id;
    const { text } = parseBody(chatRequest, req.body);
    await useAllowance(db, userId);
    const decision = await moderate(text);
    if (decision.outcome === 'blocked') {
      throw new ApiError('MESSAGE_BLOCKED', 'This message was not posted. Please keep the chat friendly.');
    }
    if (decision.outcome === 'unavailable') {
      throw new ApiError('MODERATION_UNAVAILABLE', "This message can't be checked right now, so it was not posted.");
    }
    const message = await addMessage(db, matchId, userId, text, decision.decidedBy);
    announce(matchId);
    res.status(201).json({ message });
  });
  router.get('/matches/:id/chat', match, async (req, res) => {
    const { before } = parseBody(chatHistoryQuery, req.query);
    res.json({ messages: await history(db, req.params.id as string, before) });
  });
  return router;
}
