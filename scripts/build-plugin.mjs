import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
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
const outHook = resolve(scriptsDir, 'track-ai-edits.mjs');
cpSync(resolve(distHost, 'track-ai-edits.mjs'), outHook);

// Copy bundled sidecar server & Vite client assets
const sidecarDir = resolve(outPlugin, 'sidecars', 'workbench');
const outPublic = resolve(sidecarDir, 'public');
const outMain = resolve(sidecarDir, 'main.mjs');
mkdirSync(sidecarDir, { recursive: true });
cpSync(resolve(distHost, 'main.mjs'), outMain);
cpSync(distClient, outPublic, { recursive: true });

// Verify plugin:// protocol compatibility of assembled artifacts
function verifyAssembledPlugin() {
  const indexPath = join(outPublic, 'index.html');
  const html = readFileSync(indexPath, 'utf-8');

  if (/\btype\s*=\s*["']module["']/i.test(html)) {
    throw new Error('[build-plugin] 产物 index.html 禁止包含 type="module"（Antigravity plugin:// 协议会拒绝 ESM CORS）');
  }
  if (/\brel\s*=\s*["']modulepreload["']/i.test(html)) {
    throw new Error('[build-plugin] 产物 index.html 禁止包含 rel="modulepreload"');
  }
  if (/\bcrossorigin\b/i.test(html)) {
    throw new Error('[build-plugin] 产物 index.html 禁止包含 crossorigin 属性');
  }
  if (/["']\.\/assets\//i.test(html)) {
    throw new Error('[build-plugin] 产物 index.html 禁止使用相对路径 ./assets/，请统一使用根路径 /assets/');
  }
  if (!/<div\s+id=["']root["']\s*>\s*<\/div>/i.test(html) || !/\bid=["']bsb-diag["']/i.test(html)) {
    throw new Error('[build-plugin] 产物 index.html 必须在 #root 外部保留诊断浮层 #bsb-diag');
  }

  const assetRefs = [...html.matchAll(/(?:src|href)=["'](\/assets\/[^"'?]+)(?:\?[^"']*)?["']/gi)].map(
    (m) => m[1],
  );
  const jsRefs = assetRefs.filter((r) => r.endsWith('.js'));
  if (jsRefs.length === 0) {
    throw new Error('[build-plugin] 产物 index.html 未找到任何经典 /assets/*.js 入口脚本');
  }
  for (const ref of assetRefs) {
    const abs = join(outPublic, ref.replace(/^\/+/, ''));
    if (!existsSync(abs)) {
      throw new Error(`[build-plugin] index.html 引用的资源不存在：${ref}`);
    }
  }

  const assetsDir = join(outPublic, 'assets');
  const jsFiles = existsSync(assetsDir)
    ? readdirSync(assetsDir).filter((f) => f.endsWith('.js'))
    : [];
  if (jsFiles.length !== 1) {
    throw new Error(`[build-plugin] 期望单文件 IIFE 脚本，但 public/assets/ 下存在 ${jsFiles.length} 个 .js 文件：${jsFiles.join(', ')}`);
  }

  const bundlePath = join(assetsDir, jsFiles[0]);
  const bundleCode = readFileSync(bundlePath, 'utf-8');
  if (/\b__vite__mapDeps\b/.test(bundleCode)) {
    throw new Error('[build-plugin] 前端产物仍包含 __vite__mapDeps 动态预加载映射，可能导致运行时注入 modulepreload');
  }
  if (/\bimport\.meta\b/.test(bundleCode)) {
    throw new Error('[build-plugin] 前端 IIFE 产物仍包含未替换的 import.meta，经典脚本会报 SyntaxError');
  }

  // Syntax-check built JS entry points with node --check
  for (const jsTarget of [bundlePath, outMain, outHook]) {
    execFileSync(process.execPath, ['--check', jsTarget], { stdio: 'inherit', windowsHide: true });
  }
}

verifyAssembledPlugin();

console.log(`[build-plugin] Assembled & verified plugin bundle at ${outPlugin}`);
