#!/usr/bin/env node
/**
 * scripts/check-invariants.mjs
 *
 * Mechanical architecture, runtime-contract, accessibility & safety invariant checker.
 * Every failure names the exact file, rule ID, and supported replacement.
 *
 * Explicit audited line exception syntax:
 *   // bsb-allow(<rule-id>): <reason> (expires: YYYY-MM-DD, approved: <human>)
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');

/**
 * Exact 20 CSS theme tokens injected by Antigravity Desktop App 2.43.1 via
 * `postMessage({ type: 'theme-change', payload: { cssVariables } })`.
 * Note: host intentionally omits `--success` and `--warning`.
 */
export const VERIFIED_HOST_CSS_TOKENS = new Set([
  '--background',
  '--card',
  '--muted',
  '--border',
  '--foreground',
  '--muted-foreground',
  '--primary',
  '--primary-foreground',
  '--secondary',
  '--secondary-foreground',
  '--placeholder',
  '--card-border',
  '--error',
  '--code-foreground',
  '--font-family',
  '--editor-font-family',
  '--card-foreground',
  '--accent',
  '--accent-foreground',
  '--ring',
]);

function walkFiles(dir, exts) {
  const out = [];
  if (!existsSync(dir)) return out;
  const stack = [dir];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const ent of readdirSync(cur, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === 'dist' || ent.name === '.git') continue;
      const full = join(cur, ent.name);
      if (ent.isDirectory()) stack.push(full);
      else if (exts.some((ext) => ent.name.endsWith(ext))) out.push(full);
    }
  }
  return out;
}

const EXCEPTION_RE =
  /bsb-allow\(([a-z0-9-]+)\):.+?\(expires:\s*(\d{4}-\d{2}-\d{2}),\s*approved:\s*([^)]+)\)/;

function hasValidException(lines, lineIdx, ruleId) {
  const candidates = [lines[lineIdx] || '', lines[lineIdx - 1] || ''];
  for (const text of candidates) {
    const m = text.match(EXCEPTION_RE);
    if (!m || m[1] !== ruleId) continue;
    const expiry = m[2];
    const approver = m[3].trim();
    const today = new Date().toISOString().slice(0, 10);
    if (approver && expiry >= today) return true;
  }
  return false;
}

/**
 * Brace- and quote-aware extractor for JSX `<button ...>` opening tags so
 * `=>` inside `onClick={() => ...}` never terminates the tag prematurely.
 */
function extractJsxButtonOpenTags(content) {
  const tags = [];
  const re = /<button(?=[\s>])/g;
  let m;
  while ((m = re.exec(content)) !== null) {
    let i = m.index + '<button'.length;
    let braceDepth = 0;
    let quote = null;
    while (i < content.length) {
      const ch = content[i];
      if (quote) {
        if (ch === '\\') {
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else {
        if (ch === '"' || ch === "'" || ch === '`') quote = ch;
        else if (ch === '{') braceDepth++;
        else if (ch === '}' && braceDepth > 0) braceDepth--;
        else if (ch === '>' && braceDepth === 0) {
          const lineIdx = content.slice(0, m.index).split(/\r?\n/).length - 1;
          tags.push({ tag: content.slice(m.index, i + 1), lineIdx });
          break;
        }
      }
      i++;
    }
  }
  return tags;
}

export function checkInvariants(rootDir = REPO_ROOT) {
  const violations = [];
  const add = (ruleId, file, lineNumber, message) => {
    violations.push({ ruleId, file, lineNumber, message });
  };

  const scanFile = (absPath, checks) => {
    const rel = relative(rootDir, absPath).replace(/\\/g, '/');
    const content = readFileSync(absPath, 'utf-8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const check of checks) {
        if (check.test(line, content, i, lines)) {
          if (!hasValidException(lines, i, check.id)) {
            add(check.id, rel, i + 1, check.message);
          }
        }
      }
    }
  };

  // 1. Layer boundary: src/shared must be 100% platform-neutral
  for (const f of walkFiles(join(rootDir, 'src', 'shared'), ['.ts', '.tsx'])) {
    scanFile(f, [
      {
        id: 'shared-platform-purity',
        test: (line) =>
          /\bfrom\s+['"](node:|(\.\.\/)+(host|client)\/)/.test(line) ||
          /\b(window|document)\b/.test(line.replace(/\/\/.*$/, '')),
        message:
          'src/shared/ 必须保持平台无关，禁止导入 node:*、host/client 或访问 window/document；请将平台代码放入 src/host/ 或 src/client/。',
      },
    ]);
  }

  // 2. Layer boundary & client UI guards
  for (const f of walkFiles(join(rootDir, 'src', 'client'), ['.ts', '.tsx'])) {
    const rel = relative(rootDir, f).replace(/\\/g, '/');
    scanFile(f, [
      {
        id: 'client-no-host-import',
        test: (line) => /\bfrom\s+['"](node:|(\.\.\/)+host\/)/.test(line),
        message:
          'src/client/ 禁止直接导入 src/host/ 或 node:*；请通过 src/client/core/api-client.ts 调用后端接口。',
      },
      {
        id: 'no-native-alert-confirm',
        test: (line) => /\bwindow\.(alert|confirm)\s*\(/.test(line.replace(/\/\/.*$/, '')),
        message:
          '禁止使用阻塞式 window.alert / window.confirm；请改用 useWorkbenchStore 的 pushToast() 或 requestConfirm()。',
      },
    ]);

    if (f.endsWith('.tsx')) {
      const content = readFileSync(f, 'utf-8');
      const lines = content.split(/\r?\n/);
      for (const { tag, lineIdx } of extractJsxButtonOpenTags(content)) {
        if (
          /\bbsb-icon-btn\b/.test(tag) &&
          !/\b(aria-label|aria-labelledby|title)\s*=/.test(tag)
        ) {
          if (!hasValidException(lines, lineIdx, 'icon-btn-accessible-name')) {
            add(
              'icon-btn-accessible-name',
              rel,
              lineIdx + 1,
              '仅图标按钮（bsb-icon-btn）必须提供 aria-label 或 title，以保障无障碍访问与 ARIA 驱动定位。',
            );
          }
        }
      }
    }
  }

  // 3. FileEditorHost must dispatch exclusively through workbenchRegistry.resolveFileViewer()
  const editorHost = join(rootDir, 'src', 'client', 'editor', 'FileEditorHost.tsx');
  if (existsSync(editorHost)) {
    scanFile(editorHost, [
      {
        id: 'viewer-registry-dispatch',
        test: (line) => {
          const codeOnly = line.replace(/\/\/.*$/, '');
          return (
            /\bfrom\s+['"]\.\/(CodeMirrorEditor|MarkdownViewer|HtmlSandboxViewer|JsonlViewer|LargeFileViewer)/.test(
              codeOnly,
            ) || /\bviewerHint\s*===/.test(codeOnly)
          );
        },
        message:
          'FileEditorHost.tsx 禁止直接导入具体预览器或硬编码 viewerHint 分支；请注册到 src/client/editor/builtin-viewers.tsx 或 workbenchRegistry.registerFileViewer()。',
      },
    ]);
  }

  // 4. Verified Antigravity host CSS tokens + single theme mapping layer in global.css
  for (const f of walkFiles(join(rootDir, 'src', 'client'), ['.css'])) {
    const rel = relative(rootDir, f).replace(/\\/g, '/');
    const isGlobal = rel === 'src/client/styles/global.css';
    const content = readFileSync(f, 'utf-8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const codeOnly = lines[i].replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of codeOnly.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
        const token = m[1];
        if (token.startsWith('--bsb-')) continue;
        if (isGlobal) {
          if (!VERIFIED_HOST_CSS_TOKENS.has(token)) {
            if (!hasValidException(lines, i, 'valid-host-css-tokens')) {
              add(
                'valid-host-css-tokens',
                rel,
                i + 1,
                `未知的 Antigravity 宿主 CSS 变量 "${token}"（宿主仅推送 20 个已实测变量，不含 --success/--warning）；请使用已验证宿主变量或自定义 --bsb-* 语义变量。`,
              );
            }
          }
        } else {
          if (!hasValidException(lines, i, 'valid-host-css-tokens')) {
            add(
              'valid-host-css-tokens',
              rel,
              i + 1,
              `组件样式禁止直接引用未映射变量 "${token}"；请先在 src/client/styles/global.css 映射为 --bsb-* 语义变量后引用。`,
            );
          }
        }
      }
    }
  }

  // 5. Layer boundary: src/host must never import src/client
  for (const f of walkFiles(join(rootDir, 'src', 'host'), ['.ts', '.tsx'])) {
    scanFile(f, [
      {
        id: 'host-no-client-import',
        test: (line) => /\bfrom\s+['"](\.\.\/)+client\//.test(line),
        message:
          'src/host/ 禁止导入 src/client/；共享契约请放到 src/shared/types.ts。',
      },
    ]);
  }

  // 6. Single-source backends + Git safety + no shell injection across src/host/
  for (const f of walkFiles(join(rootDir, 'src', 'host'), ['.ts'])) {
    const rel = relative(rootDir, f).replace(/\\/g, '/');
    scanFile(f, [
      {
        id: 'git-single-entrypoint',
        test: (line) =>
          rel !== 'src/host/git/git-cli.ts' &&
          /\b(execFile|execFileSync|spawn|spawnSync|execFileAsync)\s*\(\s*['"]git['"]/.test(line),
        message:
          '禁止绕过统一安全封装直接执行 git；请改用 src/host/git/git-cli.ts 的 runGit()（自动注入 -c core.quotepath=false 并校验允许子命令白名单）。',
      },
      {
        id: 'no-shell-exec',
        test: (line) =>
          /\bshell\s*:\s*true\b/.test(line) ||
          /\bimport\s*\{[^}]*\bexec\b[^}]*\}\s*from\s*['"]node:child_process['"]/.test(line),
        message:
          '禁止使用 shell: true 或 child_process.exec（防命令注入）；请改用 execFile/spawn 传参数组。',
      },
      {
        id: 'single-mime-source',
        test: (line) =>
          rel !== 'src/host/fs/mime.ts' &&
          /\b(const|let)\s+(MIME_MAP|STATIC_MIME)\b/.test(line),
        message:
          '禁止重复定义 MIME 映射表；请改用 src/host/fs/mime.ts 的 getMimeTypeForExt()。',
      },
      {
        id: 'single-ai-edit-rules',
        test: (line) =>
          rel !== 'src/host/session/tool-edit-rules.ts' &&
          /\bconst\s+FILE_WRITE_TOOLS\b/.test(line),
        message:
          '禁止重复声明 FILE_WRITE_TOOLS；请从 src/host/session/tool-edit-rules.ts 导入唯一权威定义。',
      },
      {
        id: 'single-plugin-data-dir',
        test: (line) =>
          rel !== 'src/host/config.ts' &&
          /\bprocess\.env\.(PLUGIN_DATA|ANTIGRAVITY_EXECUTABLE_DATA_DIR)\b/.test(
            line.replace(/\/\/.*$/, ''),
          ),
        message:
          '禁止直接读取 PLUGIN_DATA / ANTIGRAVITY_EXECUTABLE_DATA_DIR；请统一调用 src/host/config.ts 的 resolvePluginDataDir()。',
      },
    ]);
  }

  // 7. HTML sandbox isolation boundary: never emit allow-same-origin
  const htmlViewer = join(rootDir, 'src', 'client', 'editor', 'HtmlSandboxViewer.tsx');
  if (existsSync(htmlViewer)) {
    scanFile(htmlViewer, [
      {
        id: 'html-sandbox-opaque-origin',
        test: (line) => {
          const codeOnly = line.replace(/\/\/.*$/, '');
          return /['"`][^'"`]*allow-same-origin[^'"`]*['"`]/.test(codeOnly);
        },
        message:
          'HTML 沙箱 iframe 严禁添加 allow-same-origin（否则会暴露 Sidecar 同源 API 与 Token）；请保持不透明源隔离。',
      },
    ]);
  }

  // 8. Antigravity Sidecar runtime contract: keep sidecar_sdk external for --import register_loader.js
  const buildHostScript = join(rootDir, 'scripts', 'build-host.mjs');
  if (existsSync(buildHostScript)) {
    const content = readFileSync(buildHostScript, 'utf-8');
    if (!/external\s*:\s*\[[^\]]*['"]sidecar_sdk['"]/.test(content)) {
      add(
        'sidecar-sdk-external',
        'scripts/build-host.mjs',
        1,
        'scripts/build-host.mjs 必须将 "sidecar_sdk" 保留在 esbuild external 列表中，以匹配 Antigravity 宿主 --import register_loader.js 运行时注入。',
      );
    }
  }

  // 9. Windows safe local deployment: never rmSync(targetPlugin) root directory
  const deployScript = join(rootDir, 'scripts', 'deploy-local.mjs');
  if (existsSync(deployScript)) {
    scanFile(deployScript, [
      {
        id: 'windows-safe-deploy',
        test: (line) => {
          const codeOnly = line.replace(/\/\/.*$/, '');
          return /\brmSync\s*\(\s*targetPlugin\b/.test(codeOnly);
        },
        message:
          'Windows 下 Antigravity 桌面端会持有插件目录监听句柄，禁止 rmSync(targetPlugin)；请使用原地 cpSync(..., { force: true }) 并仅清理过期 assets 文件。',
      },
    ]);
  }

  // 10. Verification script: detached spawn must not pipe stdio (hangs parent process on exit)
  const controlScript = join(
    rootDir,
    '.agents',
    'skills',
    'verify-better-sidebar',
    'scripts',
    'control-bsb.mjs',
  );
  if (existsSync(controlScript)) {
    const content = readFileSync(controlScript, 'utf-8');
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (/\bdetached\s*:\s*true\b/.test(lines[i])) {
        const windowBlock = lines.slice(i, Math.min(lines.length, i + 6)).join('\n');
        if (/stdio\s*:\s*\[[^\]]*['"]pipe['"]/.test(windowBlock)) {
          if (!hasValidException(lines, i, 'detached-spawn-no-pipe')) {
            add(
              'detached-spawn-no-pipe',
              relative(rootDir, controlScript).replace(/\\/g, '/'),
              i + 1,
              'detached: true 的子进程禁止使用 "pipe" stdio（会导致父脚本事件循环挂起）；请改用 openSync() 文件描述符或 "ignore"。',
            );
          }
        }
      }
    }
  }

  // 11. Antigravity plugin:// protocol compatibility: single-file IIFE build + external diag overlay + static 404
  const viteConfigPath = join(rootDir, 'vite.config.ts');
  if (existsSync(viteConfigPath)) {
    const viteContent = readFileSync(viteConfigPath, 'utf-8');
    const missing = [];
    if (!/\bbase\s*:\s*['"]\/['"]/.test(viteContent)) missing.push("base: '/'");
    if (!/\bmodulePreload\s*:\s*false\b/.test(viteContent)) missing.push('modulePreload: false');
    if (!/\bformat\s*:\s*['"]iife['"]/.test(viteContent)) missing.push("format: 'iife'");
    if (!/\binlineDynamicImports\s*:\s*true\b/.test(viteContent))
      missing.push('inlineDynamicImports: true');
    if (missing.length > 0) {
      add(
        'sidecar-iife-build-config',
        'vite.config.ts',
        1,
        `Antigravity UI Sidecar 在 plugin:// 协议下必须输出单文件经典 IIFE 脚本，vite.config.ts 缺少配置：${missing.join(', ')}。`,
      );
    }
  }

  const indexHtmlPath = join(rootDir, 'index.html');
  if (existsSync(indexHtmlPath)) {
    const htmlContent = readFileSync(indexHtmlPath, 'utf-8');
    const rootIdx = htmlContent.indexOf('<div id="root"></div>');
    const diagIdx = htmlContent.indexOf('id="bsb-diag"');
    if (rootIdx < 0 || diagIdx < 0 || diagIdx < rootIdx) {
      add(
        'sidecar-diag-outside-root',
        'index.html',
        1,
        'index.html 必须在 <div id="root"></div> 外部（之后）保留诊断浮层 #bsb-diag，防止 React 挂载期异常导致静默黑屏。',
      );
    }
  }

  const hostServerPath = join(rootDir, 'src', 'host', 'server.ts');
  if (existsSync(hostServerPath)) {
    const serverContent = readFileSync(hostServerPath, 'utf-8');
    if (
      /serveStatic\(\s*['"]\/index\.html['"]/.test(serverContent) &&
      !/isStaticAssetPathname/.test(serverContent)
    ) {
      add(
        'sidecar-static-404-guard',
        'src/host/server.ts',
        1,
        'src/host/server.ts 在回退返回 /index.html 前必须通过 isStaticAssetPathname() 拦截静态资源路径，缺失的 JS/CSS/字体必须返回 404。',
      );
    }
  }

  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const violations = checkInvariants();
  if (violations.length > 0) {
    console.error(`[check-invariants] 发现 ${violations.length} 项架构/安全不变量违规：\n`);
    for (const v of violations) {
      console.error(`  ✗ [${v.ruleId}] ${v.file}:${v.lineNumber}`);
      console.error(`    ${v.message}\n`);
    }
    console.error(
      '提示：如确需经审批的临时例外，可在违规行或上一行标注：// bsb-allow(<rule-id>): <原因> (expires: YYYY-MM-DD, approved: <审批人>)',
    );
    process.exit(1);
  }
  console.log('[check-invariants] 全部架构与安全不变量检查通过 (0 violations)');
}
