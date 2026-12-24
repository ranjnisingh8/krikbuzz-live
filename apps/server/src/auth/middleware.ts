import type { User } from '@krikbuzz/contract';
import type { Request, RequestHandler } from 'express';
import type { Db } from '../db.ts';
import { ApiError } from '../http/errors.ts';
import type { Tokens } from './tokens.ts';
import { findUser } from './users.ts';

const users = new WeakMap<Request, User>();

/** The signed-in user. Only valid on routes behind `requireUser` or `requireAdmin`. */
export function currentUser(req: Request): User {
  const user = users.get(req);
  if (!user) throw new Error('currentUser used on a route without authentication');
  return user;
}

export function createGuards(db: Db, tokens: Tokens) {
  const requireUser: RequestHandler = async (req, _res, next) => {
    const token = /^Bearer (\S+)$/i.exec(req.get('authorization') ?? '')?.[1];
    const userId = token && (await tokens.verify(token));
    // The role is read from the database each time, so role changes apply at once.
    const user = userId ? await findUser(db, userId) : undefined;
    if (!user) throw new ApiError('UNAUTHENTICATED', 'Please log in to continue.');
    users.set(req, user);
    next();
  };
  const adminOnly: RequestHandler = (req, _res, next) => {
    if (currentUser(req).role !== 'admin') {
      throw new ApiError('FORBIDDEN', 'Only an admin can do this.');
    }
    next();
  };
  return { requireUser, requireAdmin: [requireUser, adminOnly] };
}
export type Guards = ReturnType<typeof createGuards>;
