import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PublicConfig } from './config';

let client: SupabaseClient | null = null;
export let publicConfig: PublicConfig | null = null;

export function initSupabase(cfg: PublicConfig) {
  publicConfig = cfg;
  client = createClient(cfg.supabaseUrl, cfg.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
  });
  return client;
}

export function supabase(): SupabaseClient {
  if (!client) throw new Error('Supabase client not initialised');
  return client;
}

/** Returns an access token with at least `minMinutes` of validity (refreshing if needed). */
export async function freshToken(minMinutes = 2): Promise<string | null> {
  const sb = supabase();
  const { data } = await sb.auth.getSession();
  let session = data.session;
  if (!session) return null;
  const remaining = (session.expires_at ?? 0) * 1000 - Date.now();
  if (remaining < minMinutes * 60_000) {
    const r = await sb.auth.refreshSession();
    session = r.data.session ?? session;
  }
  return session.access_token;
}
