// Unit tests never touch the network; provide syntactically valid placeholder configuration.
process.env.SUPABASE_URL ??= 'https://example.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY ??= 'sb_publishable_unit_test_placeholder';
process.env.LOG_LEVEL ??= 'fatal';
process.env.NODE_ENV = 'test';
