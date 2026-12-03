# Deployment (Render + Supabase)

## One-time setup

1. **Supabase** — apply `supabase/migrations/*.sql` (already applied to the project created for
   this platform). In *Authentication → URL Configuration* set **Site URL** to the Render URL and add
   `<render-url>/auth` to **Redirect URLs** (confirmation and password-reset emails link there).
2. **Render** — create the web service from this repository (or the `render.yaml` Blueprint).
   Build: `npm ci --include=dev && npm run build`. Start: `npm start`. Health check: `/api/health`.
3. **Environment variables** (Render dashboard → Environment):
   * `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` (publishable key, never the secret key)
   * `GEMINI_API_KEY` (secret), `GEMINI_MODEL` (e.g. a current Gemini Pro or Flash model; the
     startup log verifies it and lists available models if it is wrong), optional `GEMINI_MODEL_LIGHT`
   * Detection (optional — detection reports "not configured" without a key):
     `DETECTION_PROVIDER=sapling` + `SAPLING_API_KEY` (secret; free tier available), or
     `DETECTION_PROVIDER=gptzero` + `GPTZERO_API_KEY` (secret). The value must be exactly one of
     `gptzero`, `sapling`, `aidet` — any other value stops the server at startup.
   * `ACCESS_ALLOWLIST` — your email (and colleagues'), so strangers cannot use your AI credits
   * `APP_ORIGIN` — the public URL
   * `NODE_ENV=production`, `NODE_OPTIONS=--max-old-space-size=384`
4. Deploy and check the logs for `BTEC AI server listening` and `Gemini models verified`.

## Capacity notes

* The free Render plan has 512 MB RAM and sleeps after inactivity. Processing the 293-page student
  book needs ~320 MB of heap; it fits, but processing several large books concurrently will not.
  `JOB_CONCURRENCY` (default 2) limits parallel jobs.
* Supabase free projects pause after a week of inactivity.
