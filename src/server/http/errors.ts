import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { MulterError } from 'multer';
import { logger } from '../logger.js';

/**
 * Errors that are safe to show to the client carry a stable `code` the UI can translate.
 * Anything else becomes a generic 500 — internal details stay in the server log.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);
export const notFound = (what = 'resource') => new AppError(404, 'not_found', `The requested ${what} was not found.`);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
export const unavailable = (code: string, message: string) => new AppError(503, code, message);

/** Map PostgREST / Postgres errors from supabase-js to safe AppErrors. */
export function fromDbError(err: { code?: string; message?: string; details?: string } | null, context: string): AppError {
  if (!err) return new AppError(500, 'db_error', 'Database error.');
  const msg = err.message ?? '';
  if (msg.includes('assessment_locked')) {
    return new AppError(409, 'assessment_locked', 'This assessment is approved. Reopen it before making changes.');
  }
  if (err.code === 'PGRST301' || /jwt expired/i.test(msg)) {
    return new AppError(401, 'session_expired', 'Your session expired. Please sign in again.');
  }
  if (err.code === '23505') return new AppError(409, 'duplicate', 'A record with the same unique value already exists.');
  if (err.code === '23503') return new AppError(400, 'invalid_reference', 'A referenced record does not exist or is not yours.');
  if (err.code === '23514') return new AppError(400, 'constraint_violation', 'The data violates a validation rule.');
  if (err.code === '42501') return new AppError(403, 'forbidden', 'You do not have access to this record.');
  if (err.code === 'PGRST116') return new AppError(404, 'not_found', 'The requested record was not found.');
  logger.error({ err, context }, 'database error');
  return new AppError(500, 'db_error', 'A database error occurred.');
}

export const notFoundHandler: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'not_found', message: 'Endpoint not found.' } });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (res.headersSent) return;
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'validation_failed',
        message: 'The request is invalid.',
        details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    });
    return;
  }
  if (err instanceof MulterError) {
    const code = err.code === 'LIMIT_FILE_SIZE' ? 'file_too_large' : 'upload_failed';
    res.status(400).json({ error: { code, message: err.message } });
    return;
  }
  if (err?.type === 'entity.too.large') {
    res.status(413).json({ error: { code: 'payload_too_large', message: 'Request body is too large.' } });
    return;
  }
  logger.error({ err, path: req.path, method: req.method }, 'unhandled error');
  res.status(500).json({ error: { code: 'internal_error', message: 'Something went wrong on the server.' } });
};
