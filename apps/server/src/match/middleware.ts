import type { RequestHandler } from 'express';
import { ApiError } from '../http/errors.ts';
import type { BallStore } from './store.ts';

export const matchNotFound = () => new ApiError('MATCH_NOT_FOUND', 'No such match.');

/** Refuses a request whose `:id` is not a match. Runs after the token and role checks. */
export const requireMatch = (balls: BallStore): RequestHandler => async (req, _res, next) => {
  if ((await balls.lastSeq(req.params.id as string)) === null) throw matchNotFound();
  next();
};
