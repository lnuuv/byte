import { z } from 'zod';

/**
 * Central, validated configuration. Everything provider- or deployment-specific is read here
 * and nowhere else. Secrets never leave the server (see publicConfig for what the browser gets).
 */
const optional = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== '' ? v.trim() : undefined));

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(8080),
  APP_ORIGIN: optional,
  SUPABASE_URL: z.string().url(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  ACCESS_ALLOWLIST: optional,

  AI_PROVIDER: z.enum(['gemini', 'claude']).default('gemini'),
  GEMINI_API_KEY: optional,
  GEMINI_MODEL: optional,
  GEMINI_MODEL_LIGHT: optional,
  GEMINI_API_BASE: z.string().url().default('https://generativelanguage.googleapis.com/v1beta'),
  ANTHROPIC_API_KEY: optional,
  ANTHROPIC_MODEL: optional,

  EMBEDDING_PROVIDER: z.enum(['gemini']).default('gemini'),
  GEMINI_EMBEDDING_MODEL: z.string().default('gemini-embedding-001'),

  DETECTION_PROVIDER: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim().toLowerCase() || undefined : v),
    z.enum(['gptzero', 'aidet', 'sapling']).default('gptzero'),
  ),
  GPTZERO_API_KEY: optional,
  GPTZERO_MODEL_VERSION: optional,
  GPTZERO_API_BASE: z.string().url().default('https://api.gptzero.me'),
  AIDET_URL: optional,
  SAPLING_API_KEY: optional,
  SAPLING_MODEL_VERSION: optional,
  SAPLING_API_BASE: z.string().url().default('https://api.sapling.ai'),

  MAX_UPLOAD_MB: z.coerce.number().positive().max(50).default(40),
  JOB_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export type AppConfig = z.infer<typeof EnvSchema> & {
  allowlist: { emails: Set<string>; domains: Set<string> } | null;
};

function parseAllowlist(raw: string | undefined): AppConfig['allowlist'] {
  if (!raw) return null;
  const emails = new Set<string>();
  const domains = new Set<string>();
  for (const entry of raw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (entry.startsWith('@')) domains.add(entry.slice(1));
    else emails.add(entry);
  }
  return emails.size + domains.size > 0 ? { emails, domains } : null;
}

function load(): AppConfig {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    // Fail fast with a readable message; never print values (they may be secrets).
    throw new Error(`Invalid server configuration:\n${issues}`);
  }
  return { ...parsed.data, allowlist: parseAllowlist(parsed.data.ACCESS_ALLOWLIST) };
}

export const config: AppConfig = load();

export function isEmailAllowed(email: string | undefined | null): boolean {
  const list = config.allowlist;
  if (!list) return true;
  if (!email) return false;
  const e = email.toLowerCase();
  const domain = e.split('@')[1] ?? '';
  return list.emails.has(e) || list.domains.has(domain);
}

/** The only configuration the browser receives. Contains no secrets. */
export function publicConfig() {
  return {
    supabaseUrl: config.SUPABASE_URL,
    supabasePublishableKey: config.SUPABASE_PUBLISHABLE_KEY,
    maxUploadMb: config.MAX_UPLOAD_MB,
    accessRestricted: config.allowlist !== null,
  };
}
