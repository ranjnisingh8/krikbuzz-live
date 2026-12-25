import { ERROR_STATUS, type ErrorCode } from '@krikbuzz/contract';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';
import type { z } from 'zod';

/** An error that is safe to show to the client. */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details: { fields?: Record<string, string>; retryAfter?: number } = {},
  ) {
    super(message);
  }
}

export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.output<T> {
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;
  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) fields[issue.path.join('.') || 'body'] ??= issue.message;
  throw new ApiError('INVALID_INPUT', 'Some fields are missing or invalid.', { fields });
}

export const notFound: RequestHandler = () => {
  throw new ApiError('NOT_FOUND', 'No such endpoint.');
};

function toApiError(error: unknown): ApiError | undefined {
  if (error instanceof ApiError) return error;
  // Errors raised by Express's JSON body parser.
  const type = (error as { type?: string } | null)?.type;
  if (type === 'entity.too.large') return new ApiError('BODY_TOO_LARGE', 'The request is too large.');
  const status = (error as { status?: number } | null)?.status;
  if (status !== undefined && status >= 400 && status < 500) {
    return new ApiError('INVALID_INPUT', 'The request could not be read.');
  }
  return undefined;
}

export function errorHandler(log: Logger): ErrorRequestHandler {
  return (error, req, res, next) => {
    if (res.headersSent) {
      // Too late for an error reply. Express cuts the connection, so the client sees a failure.
      log.error({ err: error, method: req.method, path: req.path }, 'failed while replying');
      return next(error);
    }
    let known = toApiError(error);
    if (!known) {
      log.error({ err: error, method: req.method, path: req.path }, 'unhandled error');
      known = new ApiError('INTERNAL', 'Something went wrong. Please try again.');
    }
    const { fields, retryAfter } = known.details;
    if (retryAfter !== undefined) res.set('Retry-After', String(retryAfter));
    res
      .status(ERROR_STATUS[known.code])
      .json({ error: { code: known.code, message: known.message, ...(fields && { fields }) } });
  };
}
