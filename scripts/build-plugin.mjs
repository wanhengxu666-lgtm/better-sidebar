import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const distClient = resolve(rootDir, 'dist', 'client');
const distHost = resolve(rootDir, 'dist', 'host');
const pluginAssets = resolve(rootDir, 'plugin-assets');
const outPlugin = resolve(rootDir, 'dist', 'plugin');

if (!existsSync(distClient)) {
  throw new Error('Missing dist/client — run npm run build:client first.');
}
if (!existsSync(resolve(distHost, 'main.mjs'))) {
  throw new Error('Missing dist/host/main.mjs — run npm run build:host first.');
}

rmSync(outPlugin, { recursive: true, force: true });
mkdirSync(outPlugin, { recursive: true });

// Copy static plugin manifest, skills, hooks.json, logo, sidecar metadata
cpSync(pluginAssets, outPlugin, { recursive: true });

// Copy bundled hook script
const scriptsDir = resolve(outPlugin, 'scripts');
mkdirSync(scriptsDir, { recursive: true });
cpSync(resolve(distHost, 'track-ai-edits.mjs'), resolve(scriptsDir, 'track-ai-edits.mjs'));

// Copy bundled sidecar server & Vite client assets
const sidecarDir = resolve(outPlugin, 'sidecars', 'workbench');
mkdirSync(sidecarDir, { recursive: true });
cpSync(resolve(distHost, 'main.mjs'), resolve(sidecarDir, 'main.mjs'));
cpSync(distClient, resolve(sidecarDir, 'public'), { recursive: true });

console.log(`[build-plugin] Assembled plugin bundle at ${outPlugin}`);
