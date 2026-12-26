// The API contract as code. docs/API_CONTRACT.md is the human-readable version;
// a test checks that every example in that document parses against these schemas.
import { z } from 'zod';

export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export const ROLES = ['fan', 'admin'] as const;

export const ERROR_STATUS = {
  INVALID_INPUT: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  MATCH_NOT_FOUND: 404,
  EMAIL_TAKEN: 409,
  ALREADY_PREDICTED: 409,
  OVER_LOCKED: 409,
  ILLEGAL_SCENARIO: 409,
  BODY_TOO_LARGE: 413,
  MESSAGE_BLOCKED: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  NOT_IMPLEMENTED: 501,
  MODERATION_UNAVAILABLE: 503,
  SERVICE_UNAVAILABLE: 503,
} as const;
export type ErrorCode = keyof typeof ERROR_STATUS;

const count = z.number().int().nonnegative();
const seq = z.number().int().positive();
const time = z.iso.datetime();
const person = z.object({ id: z.string(), name: z.string() });

export const errorResponse = z.object({
  error: z.object({
    code: z.enum(Object.keys(ERROR_STATUS) as [ErrorCode, ...ErrorCode[]]),
    message: z.string().min(1),
    fields: z.record(z.string(), z.string()).optional(),
  }),
});

// --- Requests ---------------------------------------------------------------

// Trimmed and lowercased before validation, so " A@B.com " and "a@b.com" are one account.
const email = z.string().trim().toLowerCase().max(254).pipe(z.email());

export const signupRequest = z.object({
  email,
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(50).regex(/^\P{Cc}*$/u, 'must not contain control characters'),
});
export const loginRequest = z.object({ email, password: z.string().min(1).max(128) });
export const predictionRequest = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(0).max(19),
  bucket: z.enum(BUCKETS),
  round: z.number().int().positive().max(2_147_483_647).optional(),
});
export const chatRequest = z.object({
  text: z.string().trim().min(1).max(280).regex(/^[^\p{Cc}]*(?:[\n\r\t][^\p{Cc}]*)*$/u, 'must not contain control characters'),
});
export const askRequest = z.object({ question: z.string().trim().min(1).max(300) });
export const simulateRequest = z.object({
  balls: z.number().int().min(1).max(36).default(1),
  scenario: z.enum(['dot', 'four', 'six', 'wicket', 'wide', 'noball']).optional(),
});

// --- Responses --------------------------------------------------------------

export const healthResponse = z.strictObject({ status: z.literal('ok') });

export const user = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
});
export type User = z.infer<typeof user>;
export const authResponse = z.object({ token: z.string().min(1), user });
export type AuthResponse = z.infer<typeof authResponse>;

export const score = z.object({
  runs: count,
  wickets: count.max(10),
  legalBalls: count.max(120),
  overs: z.string().regex(/^\d{1,2}\.[0-5]$/),
  runRate: z.number().nonnegative(),
  target: count.nullable(),
  runsNeeded: count.nullable(),
  ballsLeft: count.nullable(),
  requiredRunRate: z.number().nonnegative().nullable(),
});

export const ball = z.object({
  type: z.literal('ball'),
  seq,
  matchId: z.string(),
  round: z.number().int().positive(),
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(0).max(19),
  ballInOver: z.number().int().min(1).max(6),
  deliveryInOver: z.number().int().positive(),
  label: z.string().regex(/^\d{1,2}\.[1-6]$/),
  batter: person,
  nonStriker: person,
  bowler: person,
  runs: z.object({ batter: count, extras: count, total: count }),
  extras: z.object({ wide: count, noBall: count, bye: count, legBye: count }),
  boundary: z.union([z.literal(4), z.literal(6)]).nullable(),
  isLegal: z.boolean(),
  isFreeHit: z.boolean(),
  wicket: z
    .object({
      kind: z.enum(['bowled', 'caught', 'lbw', 'stumped', 'hit_wicket', 'run_out']),
      playerOut: person,
      fielder: person.nullable(),
      creditedToBowler: z.boolean(),
    })
    .nullable(),
  score,
  commentary: z.object({
    text: z.string().min(1),
    source: z.enum(['ai_bank', 'ai_live', 'template']),
  }),
  ts: time,
});
export type Ball = z.infer<typeof ball>;
export type Score = z.infer<typeof score>;

/** WebSocket messages other than `ball`. Those of later build steps are added with them. */
export const resyncMessage = z.object({ type: z.literal('resync'), lastSeq: count });
const overRef = { round: z.number().int().positive(), innings: z.number().int(), over: count };
export const predictionLockMessage = z.object({
  type: z.literal('prediction_lock'), ...overRef,
  crowd: z.object({ '0-5': count, '6-10': count, '11+': count }),
});
export const overSettledMessage = z.object({
  type: z.literal('over_settled'), ...overRef, runs: count, bucket: z.enum(BUCKETS),
});
export const commentaryMessage = z.object({
  type: z.literal('commentary'), ballSeq: seq,
  commentary: z.object({ text: z.string().min(1), source: z.enum(['ai_bank', 'ai_live', 'template']) }),
});
export const highlight = z.object({ text: z.string().min(1), evidence: z.array(seq) });
export type Highlight = z.infer<typeof highlight>;
export const inningsSummaryMessage = z.object({
  type: z.literal('innings_summary'), round: z.number().int().positive(), innings: z.number().int(),
  text: z.string().min(1), highlights: z.array(highlight),
});
export const syncMessage = z.object({ type: z.literal('sync'), lastSeq: count });

export const ballsResponse = z.object({ balls: z.array(ball), nextSince: count.optional() });

/** Query of GET /balls. Digits only, so "1.5", "-1", "1e3" and "" are all refused. */
const digits = z.string().regex(/^\d{1,15}$/, 'must be a whole number, 0 or more').transform(Number);
export const sinceParam = digits;
export const ballsQuery = z.object({
  since: digits.default(0),
  limit: digits.pipe(z.number().min(1).max(1000)).optional(),
});

export const matchesResponse = z.object({
  matches: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      status: z.enum(['live', 'completed']),
      round: z.number().int().positive(),
      innings: z.number().int().min(1).max(2),
      teams: z.array(person).length(2),
      battingTeamId: z.string(),
      score,
      lastSeq: count,
      /** The first ball of this round, or the next ball if it has none yet. */
      roundStartSeq: seq,
      nextPrediction: z.object({ round: count, innings: count, over: count }).nullable(),
    }),
  ),
});

const prediction = z.object({
    id: z.string(),
    matchId: z.string(),
    round: z.number().int().positive(),
    innings: z.number().int(),
    over: count,
    bucket: z.enum(BUCKETS),
    status: z.enum(['pending', 'settled', 'void']),
    points: count.nullable(),
    createdAt: time,
});
export type Prediction = z.infer<typeof prediction>;
export const predictionResponse = z.object({ prediction });
export const myPredictionsResponse = z.object({ predictions: z.array(prediction) });

export const leaderboardQuery = z.object({ scope: z.enum(['all', 'round']).default('all') });
export const leaderboardResponse = z.object({
  leaderboard: z.array(
    z.object({
      rank: z.number().int().positive(),
      userId: z.string(),
      name: z.string(),
      points: count,
      exact: count,
      predictions: count,
    }),
  ),
});

const chatMessage = z.object({
    id: z.number().int().positive(),
    matchId: z.string(),
    user: person,
    text: z.string(),
    ballSeq: seq.nullable(),
    createdAt: time,
});
export type ChatMessage = z.infer<typeof chatMessage>;
export const chatResponse = z.object({ message: chatMessage });
export const chatHistoryQuery = z.object({ before: digits.optional() });
export const chatHistoryResponse = z.object({ messages: z.array(chatMessage) });
export const chatPush = z.object({ type: z.literal('chat'), message: chatMessage });
export const leaderboardPush = leaderboardResponse.extend({ type: z.literal('leaderboard') });

export const askResponse = z.object({
  answer: z.string().min(1),
  kind: z.enum(['answered', 'estimate', 'refused']),
  evidence: z.array(seq),
  asOfSeq: count,
});

export const simulateResponse = z.object({ balls: z.array(ball).min(1), lastSeq: seq });

export const scorecardQuery = z.object({
  round: digits.pipe(z.number().min(1).max(2_147_483_647)).optional(),
  innings: digits.pipe(z.number().min(1).max(2)).optional(),
});
export const scorecardResponse = z.object({
  round: z.number().int().positive(),
  innings: z.number().int().min(1).max(2),
  battingTeam: person,
  bowlingTeam: person,
  score,
  batters: z.array(z.object({
    id: z.string(), name: z.string(), runs: count, balls: count, fours: count, sixes: count,
    out: z.object({ kind: z.string(), bowler: person, fielder: person.nullable() }).nullable(),
  })),
  bowlers: z.array(z.object({
    id: z.string(), name: z.string(), overs: z.string(), runs: count, wickets: count, wides: count, noBalls: count,
  })),
  extras: z.object({ wide: count, noBall: count, bye: count, legBye: count }),
  summary: z.object({ text: z.string(), highlights: z.array(highlight) }).nullable(),
  asOfSeq: count,
});
export type Scorecard = z.infer<typeof scorecardResponse>;

export * from './figures.ts';
