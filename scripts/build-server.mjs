// Bundles the server into dist/server/index.js; npm dependencies stay external (installed on the host).
import { build } from 'esbuild';
await build({
  entryPoints: ['src/server/index.ts'],
  outfile: 'dist/server/index.js',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  packages: 'external',
  logLevel: 'info',
});
