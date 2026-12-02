# Integration tests (live)

These run against a **running API server** and a **real Supabase project**. They create data
for two test teachers, verify isolation and the document/assignment/submission pipeline, and
delete what they created. AI calls are exercised only if the server has a working AI key;
otherwise the tests assert that failures are reported honestly.

Required environment variables:

| Variable | Meaning |
|---|---|
| `IT_BASE_URL` | API origin, e.g. `http://localhost:8080` |
| `IT_SUPABASE_URL` / `IT_SUPABASE_KEY` | project URL and publishable key |
| `IT_EMAIL_A`, `IT_EMAIL_B`, `IT_PASSWORD` | two confirmed test accounts (same password) |

Run: `npm run test:integration`
