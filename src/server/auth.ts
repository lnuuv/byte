import type { NextFunction, Request, Response } from 'express';
import { authClient, createUserClient, type Db } from './db.js';
import { AppError } from './http/errors.js';
import { isEmailAllowed } from './config.js';

export interface AuthContext {
  userId: string;
  email: string | null;
  token: string;
  /** Unix seconds when the access token expires. */
  expiresAt: number;
  db: Db;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

// Short-lived cache of verified tokens to avoid re-verifying on every request.
const verified = new Map<string, { userId: string; email: string | null; exp: number; cachedUntil: number }>();
const CACHE_MS = 60_000;

function sweep(now: number) {
  if (verified.size < 500) return;
  for (const [k, v] of verified) if (v.cachedUntil < now) verified.delete(k);
}

async function verifyToken(token: string) {
  const now = Date.now();
  const hit = verified.get(token);
  if (hit && hit.cachedUntil > now && hit.exp * 1000 > now) return hit;

  const { data, error } = await authClient.auth.getClaims(token);
  if (error || !data?.claims?.sub) throw new AppError(401, 'unauthenticated', 'Your session is invalid or has expired.');
  const claims = data.claims as { sub: string; email?: string; exp?: number; role?: string };
  if (claims.role && claims.role !== 'authenticated') {
    throw new AppError(401, 'unauthenticated', 'A signed-in teacher account is required.');
  }
  const exp = claims.exp ?? Math.floor(now / 1000) + 300;
  const entry = { userId: claims.sub, email: claims.email ?? null, exp, cachedUntil: Math.min(now + CACHE_MS, exp * 1000) };
  verified.set(token, entry);
  sweep(now);
  return entry;
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match?.[1]) return next(new AppError(401, 'unauthenticated', 'Please sign in.'));
  const token = match[1].trim();
  try {
    const v = await verifyToken(token);
    if (!isEmailAllowed(v.email)) {
      return next(new AppError(403, 'not_allowed', 'This account is not authorised to use this deployment.'));
    }
    req.auth = { userId: v.userId, email: v.email, token, expiresAt: v.exp, db: createUserClient(token) };
    next();
  } catch (err) {
    next(err);
  }
}

export function authOf(req: Request): AuthContext {
  if (!req.auth) throw new AppError(401, 'unauthenticated', 'Please sign in.');
  return req.auth;
}
