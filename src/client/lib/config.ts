export interface PublicConfig {
  supabaseUrl: string;
  supabasePublishableKey: string;
  maxUploadMb: number;
  accessRestricted: boolean;
}

/** Runtime configuration served by the API, so one build works in every environment. */
export async function loadPublicConfig(): Promise<PublicConfig> {
  const res = await fetch('/api/public-config', { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`config ${res.status}`);
  return (await res.json()) as PublicConfig;
}
