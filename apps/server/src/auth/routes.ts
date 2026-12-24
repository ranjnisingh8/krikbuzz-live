import { type AuthResponse, loginRequest, signupRequest, type User } from '@krikbuzz/contract';
import { Router } from 'express';
import type { Db } from '../db.ts';
import { ApiError, parseBody } from '../http/errors.ts';
import { LoginLimiter } from './login-limiter.ts';
import { currentUser, type Guards } from './middleware.ts';
import { checkPassword } from './passwords.ts';
import type { Tokens } from './tokens.ts';
import { createFan, findUserForLogin } from './users.ts';

export function authRoutes(db: Db, tokens: Tokens, guards: Guards): Router {
  const router = Router();
  const limiter = new LoginLimiter();
  const session = async (user: User): Promise<AuthResponse> => ({
    token: await tokens.issue(user.id),
    user,
  });

  router.post('/auth/signup', async (req, res) => {
    const user = await createFan(db, parseBody(signupRequest, req.body));
    res.status(201).json(await session(user));
  });

  router.post('/auth/login', async (req, res) => {
    const { email, password } = parseBody(loginRequest, req.body);
    const key = `${req.ip} ${email}`;
    const retryAfter = limiter.retryAfter(key);
    if (retryAfter > 0) {
      throw new ApiError('RATE_LIMITED', 'Too many attempts. Please try again later.', { retryAfter });
    }
    const found = await findUserForLogin(db, email);
    const valid = await checkPassword(found?.passwordHash, password);
    if (!found || !valid) {
      limiter.recordFailure(key);
      throw new ApiError('INVALID_CREDENTIALS', 'Email or password is incorrect.');
    }
    limiter.clear(key);
    res.json(await session(found.user));
  });

  router.get('/me', guards.requireUser, (req, res) => {
    res.json({ user: currentUser(req) });
  });

  return router;
}
