import type { Request, Response } from 'express';
import multer from 'multer';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { z, type ZodType } from 'zod';
import { config } from '../config.js';
import { AppError } from './errors.js';
import type { LanguagePref } from '../ai/persona.js';

export const uuid = z.string().uuid();

export function param(req: Request, name: string): string {
  const v = req.params[name];
  const parsed = uuid.safeParse(v);
  if (!parsed.success) throw new AppError(400, 'invalid_id', `Invalid ${name}.`);
  return parsed.data;
}

export function body<T>(req: Request, schema: ZodType<T>): T {
  return schema.parse(req.body ?? {});
}

export function query<T>(req: Request, schema: ZodType<T>): T {
  return schema.parse(req.query ?? {});
}

/** Multipart uploads are kept in memory (size-limited) and validated by content, not by name. */
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 30, fieldSize: 200_000 },
});

/** Multipart text fields arrive as strings; this parses booleans/nullables consistently. */
export const formBool = z.preprocess((v) => (v === 'true' || v === true || v === '1' ? true : v === 'false' || v === false || v === '0' ? false : v), z.boolean());
export const formNullableUuid = z.preprocess((v) => (v === '' || v === 'null' || v === undefined ? null : v), uuid.nullable());

const userKey = (req: Request) => req.auth?.userId ?? ipKeyGenerator(req.ip ?? '0.0.0.0');

export const apiLimiter = rateLimit({ windowMs: 60_000, limit: 300, standardHeaders: 'draft-8', legacyHeaders: false, keyGenerator: userKey });
/** AI calls cost money: tighter per-teacher limit. */
export const aiLimiter = rateLimit({
  windowMs: 10 * 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false, keyGenerator: userKey,
  handler: (_req, res) => res.status(429).json({ error: { code: 'too_many_ai_requests', message: 'Too many AI requests. Please wait a few minutes.' } }),
});
export const uploadLimiter = rateLimit({ windowMs: 10 * 60_000, limit: 40, standardHeaders: 'draft-8', legacyHeaders: false, keyGenerator: userKey });

export async function languagePref(req: Request): Promise<LanguagePref> {
  const header = req.headers['x-ai-language'];
  if (header === 'ar' || header === 'en' || header === 'auto') return header;
  const { data } = await req.auth!.db.from('profiles').select('ai_language').eq('id', req.auth!.userId).maybeSingle();
  const v = data?.ai_language;
  return v === 'ar' || v === 'en' ? v : 'auto';
}

/** Server-Sent Events helper for streaming agent responses. */
export function openSse(res: Response) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
  let closed = false;
  res.on('close', () => { closed = true; clearInterval(ping); });
  return {
    send(event: string, data: unknown) {
      if (closed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end() {
      clearInterval(ping);
      if (!closed) res.end();
    },
    get closed() {
      return closed;
    },
  };
}
