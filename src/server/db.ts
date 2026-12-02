import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from './config.js';
import { fromDbError } from './http/errors.js';

/**
 * Every database / storage call is made AS the signed-in teacher: the client carries the
 * teacher's access token, so Postgres Row Level Security is the authorization boundary.
 * The server never holds a service-role key.
 */
export type Db = SupabaseClient;

export function createUserClient(accessToken: string): Db {
  return createClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    db: { schema: 'public' },
  });
}

/** Anonymous client used only to verify tokens with Supabase Auth. */
export const authClient = createClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

/** Unwraps a supabase-js result, converting errors into safe AppErrors. */
export async function must<T>(
  promise: PromiseLike<{ data: T | null; error: { code?: string; message?: string } | null }>,
  context: string,
): Promise<T> {
  const { data, error } = await promise;
  if (error) throw fromDbError(error, context);
  if (data === null) throw fromDbError({ code: 'PGRST116', message: 'not found' }, context);
  return data;
}
