import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const srcPlugin = resolve(rootDir, 'dist', 'plugin');
const targetPlugin = resolve(homedir(), '.gemini', 'config', 'plugins', 'better-sidebar');

if (!existsSync(resolve(srcPlugin, 'plugin.json'))) {
  throw new Error('Missing dist/plugin/plugin.json — run npm run build first.');
}

// Note: On Windows, Antigravity Desktop App may hold a live directory watch handle
// on targetPlugin, causing rmSync(targetPlugin) to fail with EPERM.
// Sync in-place safely: prune stale hashed assets inside public/assets, then force-copy.
mkdirSync(targetPlugin, { recursive: true });
const targetAssetsDir = join(targetPlugin, 'sidecars', 'workbench', 'public', 'assets');
const srcAssetsDir = join(srcPlugin, 'sidecars', 'workbench', 'public', 'assets');
if (existsSync(targetAssetsDir) && existsSync(srcAssetsDir)) {
  const nextNames = new Set(readdirSync(srcAssetsDir));
  for (const oldName of readdirSync(targetAssetsDir)) {
    if (!nextNames.has(oldName)) {
      try {
        rmSync(join(targetAssetsDir, oldName), { force: true });
      } catch {
        // ignore briefly locked file
      }
    }
  }
}

cpSync(srcPlugin, targetPlugin, { recursive: true, force: true });

console.log(`[deploy-local] Deployed Better Sidebar plugin to ${targetPlugin}`);
