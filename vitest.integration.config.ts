import { defineConfig } from 'vitest/config';

// Live tests against a real Supabase project (and AI providers when configured).
// Run with: npm run test:integration   (requires the variables listed in test/integration/README.md)
export default defineConfig({
  test: {
    include: ['test/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 300_000,
    hookTimeout: 300_000,
    fileParallelism: false,
  },
});
