import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { searchWorkspaceText } from '../../src/host/fs/fs-search.js';
import {
  shouldNotifyGitFile,
  shouldNotifyWorkspaceFile,
} from '../../src/host/fs/fs-watch.js';
import { getMimeTypeForExt } from '../../src/host/fs/mime.js';
import { assertSafeGitArgs, type AllowedGitArgs } from '../../src/host/git/git-cli.js';
import { FILE_WRITE_TOOLS } from '../../src/host/session/tool-edit-rules.js';
// @ts-expect-error — plain ESM script verified directly for regression proof
import { checkInvariants } from '../../scripts/check-invariants.mjs';

describe('regression guards & safety invariants', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'bsb-guard-'));
  });

  afterEach(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects forbidden remote and destructive Git commands in assertSafeGitArgs', () => {
    expect(() => assertSafeGitArgs(['push', 'origin', 'main'] as unknown as AllowedGitArgs)).toThrow(
      /未授权/,
    );
    expect(() => assertSafeGitArgs(['pull'] as unknown as AllowedGitArgs)).toThrow(/未授权/);
    expect(() => assertSafeGitArgs(['checkout', 'main'])).toThrow(/分支切换/);
    expect(() => assertSafeGitArgs(['reset', '--hard', 'HEAD~1'])).toThrow(/破坏性/);
    expect(() => assertSafeGitArgs(['rm', 'README.md'])).toThrow(/--cached/);

    // Valid local-only commands pass
    expect(() => assertSafeGitArgs(['checkout', '--', 'src/app.ts'])).not.toThrow();
    expect(() => assertSafeGitArgs(['reset', 'HEAD', '--', 'src/app.ts'])).not.toThrow();
    expect(() => assertSafeGitArgs(['rm', '--cached', '--', 'src/app.ts'])).not.toThrow();
    expect(() => assertSafeGitArgs(['grep', '-n', 'foo'])).not.toThrow();
  });

  it('returns unescaped Chinese file paths from git grep via runGit()', async () => {
    const fg = (args: string[]) =>
      execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: tmpDir, windowsHide: true });
    fg(['init', '-b', 'main']);
    fg(['config', 'user.name', 'Guard Test']);
    fg(['config', 'user.email', 'guard@test.local']);
    writeFileSync(join(tmpDir, '中文说明.md'), '包含唯一测试标记 CN_GREP_TOKEN_88\n', 'utf-8');
    fg(['add', '.']);
    fg(['commit', '-m', 'chore: add chinese doc']);

    const res = await searchWorkspaceText({
      workspaceRoot: tmpDir,
      query: 'CN_GREP_TOKEN_88',
      excludeGlobs: ['node_modules'],
    });
    expect(res.engine).toBe('git-grep');
    expect(res.matches.length).toBe(1);
    expect(res.matches[0].path).toBe('中文说明.md');
  });

  it('filters .git *.lock and atomic .tmp.* noise in fs-watch predicates', () => {
    expect(shouldNotifyGitFile('index.lock')).toBe(false);
    expect(shouldNotifyGitFile('HEAD.lock')).toBe(false);
    expect(shouldNotifyGitFile('index.tmp.1234')).toBe(false);
    expect(shouldNotifyGitFile('index')).toBe(true);
    expect(shouldNotifyGitFile('HEAD')).toBe(true);

    expect(shouldNotifyWorkspaceFile('app.ts.tmp.9999.a1b2c3d4')).toBe(false);
    expect(shouldNotifyWorkspaceFile('.file.swp')).toBe(false);
    expect(shouldNotifyWorkspaceFile('~$report.docx')).toBe(false);
    expect(shouldNotifyWorkspaceFile('app.ts')).toBe(true);
  });

  it('keeps single-source MIME and FILE_WRITE_TOOLS consistent', () => {
    expect(getMimeTypeForExt('.html')).toContain('text/html');
    expect(getMimeTypeForExt('.webp')).toBe('image/webp');
    expect(FILE_WRITE_TOOLS.has('write_file')).toBe(true);
    expect(FILE_WRITE_TOOLS.has('edit_file')).toBe(true);
  });

  it('PROVES check-invariants fails on every real past mistake class', () => {
    // Seed a synthetic mini-repo containing every guarded mistake class:
    mkdirSync(join(tmpDir, 'src', 'host', 'fs'), { recursive: true });
    mkdirSync(join(tmpDir, 'src', 'host', 'hooks'), { recursive: true });
    mkdirSync(join(tmpDir, 'src', 'client', 'editor'), { recursive: true });
    mkdirSync(join(tmpDir, 'src', 'client', 'styles'), { recursive: true });
    mkdirSync(join(tmpDir, 'src', 'shared'), { recursive: true });
    mkdirSync(join(tmpDir, 'scripts'), { recursive: true });
    mkdirSync(join(tmpDir, '.agents', 'skills', 'verify-better-sidebar', 'scripts'), {
      recursive: true,
    });

    // 1. Real past mistake: fs-search.ts calling execFileAsync('git', ...) bypassing runGit()
    writeFileSync(
      join(tmpDir, 'src', 'host', 'fs', 'fs-search.ts'),
      "const out = await execFileAsync('git', ['grep', 'foo']);\n",
    );
    // 2. Real past mistake: duplicated FILE_WRITE_TOOLS & direct PLUGIN_DATA read
    writeFileSync(
      join(tmpDir, 'src', 'host', 'hooks', 'track-ai-edits.ts'),
      "const FILE_WRITE_TOOLS = new Set(['write_file']);\nconst dir = process.env.PLUGIN_DATA;\n",
    );
    // 3. Real past mistake: duplicated STATIC_MIME table & missing static-asset 404 guard
    writeFileSync(
      join(tmpDir, 'src', 'host', 'server.ts'),
      'const STATIC_MIME = { ".html": "text/html" };\nif (serveStatic("/index.html", res)) return true;\n',
    );
    // 3b. Real past mistake: Vite ESM chunking + missing external #bsb-diag overlay
    writeFileSync(
      join(tmpDir, 'vite.config.ts'),
      "export default { base: './', build: {} };\n",
    );
    writeFileSync(
      join(tmpDir, 'index.html'),
      '<html><body><div id="root"><div id="bsb-diag"></div></div></body></html>\n',
    );
    // 4. Real past mistake: deploy-local.mjs calling rmSync(targetPlugin) -> Windows EPERM
    writeFileSync(
      join(tmpDir, 'scripts', 'deploy-local.mjs'),
      'rmSync(targetPlugin, { recursive: true, force: true });\n',
    );
    // 5. Real past mistake: detached spawn with piped stdio hanging parent shell
    writeFileSync(
      join(tmpDir, '.agents', 'skills', 'verify-better-sidebar', 'scripts', 'control-bsb.mjs'),
      "spawn('node', ['main.mjs'], {\n  detached: true,\n  stdio: ['ignore', 'pipe', 'pipe'],\n});\n",
    );
    // 6. Security & layer guard: allow-same-origin in HtmlSandboxViewer + node:* import in src/shared
    writeFileSync(
      join(tmpDir, 'src', 'client', 'editor', 'HtmlSandboxViewer.tsx'),
      "tokens.push('allow-same-origin');\n",
    );
    writeFileSync(
      join(tmpDir, 'src', 'shared', 'bad.ts'),
      "import { readFileSync } from 'node:fs';\n",
    );
    // 7. New structural guards: hardcoded viewer dispatch, missing icon-btn label, blocking dialog, unknown host CSS token, bundled sidecar_sdk
    writeFileSync(
      join(tmpDir, 'src', 'client', 'editor', 'FileEditorHost.tsx'),
      [
        "import { MarkdownViewer } from './MarkdownViewer.js';",
        'export function Bad() {',
        '  if (window.confirm("ok?")) return <button className="bsb-icon-btn" onClick={() => {}} />;',
        '  return <MarkdownViewer />;',
        '}',
      ].join('\n'),
    );
    writeFileSync(
      join(tmpDir, 'src', 'client', 'styles', 'global.css'),
      ':root { --bsb-ok: var(--success, #22c55e); }\n',
    );
    writeFileSync(
      join(tmpDir, 'scripts', 'build-host.mjs'),
      "await build({ external: ['bufferutil'] });\n",
    );

    const violations = checkInvariants(tmpDir) as Array<{ ruleId: string }>;
    const ids = new Set(violations.map((v) => v.ruleId));

    expect(ids.has('git-single-entrypoint')).toBe(true);
    expect(ids.has('single-ai-edit-rules')).toBe(true);
    expect(ids.has('single-plugin-data-dir')).toBe(true);
    expect(ids.has('single-mime-source')).toBe(true);
    expect(ids.has('windows-safe-deploy')).toBe(true);
    expect(ids.has('detached-spawn-no-pipe')).toBe(true);
    expect(ids.has('html-sandbox-opaque-origin')).toBe(true);
    expect(ids.has('shared-platform-purity')).toBe(true);
    expect(ids.has('viewer-registry-dispatch')).toBe(true);
    expect(ids.has('icon-btn-accessible-name')).toBe(true);
    expect(ids.has('no-native-alert-confirm')).toBe(true);
    expect(ids.has('valid-host-css-tokens')).toBe(true);
    expect(ids.has('sidecar-sdk-external')).toBe(true);
    expect(ids.has('sidecar-iife-build-config')).toBe(true);
    expect(ids.has('sidecar-diag-outside-root')).toBe(true);
    expect(ids.has('sidecar-static-404-guard')).toBe(true);
  });

  it('runs the bundled PostToolUse hook cleanly with empty stdout and valid JSONL', () => {
    const builtHook = join(process.cwd(), 'dist', 'host', 'track-ai-edits.mjs');
    // Fail loudly if dist/host/track-ai-edits.mjs is missing (npm run check builds host before test)
    expect(() => readFileSync(builtHook)).not.toThrow();
    const targetFile = join(tmpDir, 'src', 'demo.ts');
    const res = spawnSync(process.execPath, [builtHook], {
      input: JSON.stringify({
        session_id: 'hook-unit-1',
        cwd: tmpDir,
        tool_name: 'write_file',
        tool_input: { Path: targetFile },
      }),
      env: { ...process.env, PLUGIN_DATA: tmpDir },
      encoding: 'utf-8',
      windowsHide: true,
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toBe('');
    const line = readFileSync(join(tmpDir, 'ai-edits', 'hook-unit-1.jsonl'), 'utf-8').trim();
    const parsed = JSON.parse(line) as { path: string; toolName: string };
    expect(parsed.path.replace(/\\/g, '/')).toBe(targetFile.replace(/\\/g, '/'));
    expect(parsed.toolName).toBe('write_file');
  });
});
