import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const outDir = resolve(rootDir, 'dist', 'host');

mkdirSync(outDir, { recursive: true });

const cjsShimBanner = [
  "import { createRequire as __bsbCreateRequire } from 'node:module';",
  "const require = __bsbCreateRequire(import.meta.url);",
].join('\n');

await build({
  entryPoints: [resolve(rootDir, 'src/host/main.ts')],
  outfile: resolve(outDir, 'main.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['sidecar_sdk', 'bufferutil', 'utf-8-validate'],
  banner: { js: cjsShimBanner },
  sourcemap: false,
  logLevel: 'info',
});

await build({
  entryPoints: [resolve(rootDir, 'src/host/hooks/track-ai-edits.ts')],
  outfile: resolve(outDir, 'track-ai-edits.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: false,
  logLevel: 'info',
});

console.log('[build-host] Built dist/host/main.mjs and dist/host/track-ai-edits.mjs');
