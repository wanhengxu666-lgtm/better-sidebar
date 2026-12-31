#!/usr/bin/env node
/**
 * control-bsb.mjs — Better Sidebar 项目级端到端验证控制脚本（零外部依赖，基于 Node 26 + Chrome CDP）
 * 运行 `node .agents/skills/verify-better-sidebar/scripts/control-bsb.mjs --help` 查看完整子命令与参数说明。
 */

import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..', '..', '..', '..');
const RUNS_ROOT = join(REPO_ROOT, '.verify-runs');
const EVIDENCE_ROOT = join(REPO_ROOT, '.verify-evidence');
const BUILT_MAIN = join(REPO_ROOT, 'dist', 'plugin', 'sidecars', 'workbench', 'main.mjs');
const BUILT_PUBLIC = join(REPO_ROOT, 'dist', 'plugin', 'sidecars', 'workbench', 'public', 'index.html');
const BUILT_HOOK = join(REPO_ROOT, 'dist', 'plugin', 'scripts', 'track-ai-edits.mjs');

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--')) {
        flags[key] = next;
        i++;
      } else {
        flags[key] = true;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function getFreePort() {
  return new Promise((res, rej) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', rej);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => res(port));
    });
  });
}

function findBrowserExecutable() {
  const candidates =
    process.platform === 'win32'
      ? [
          process.env.BSB_CHROME_PATH,
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
        ]
      : [
          process.env.BSB_CHROME_PATH,
          '/usr/bin/google-chrome',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        ];
  for (const p of candidates) {
    if (p && existsSync(p)) return p;
  }
  throw new Error('未找到 Chrome 或 Edge 可执行文件，可通过环境变量 BSB_CHROME_PATH 指定路径');
}

function isPidAlive(pid) {
  if (!pid || typeof pid !== 'number') return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function killPidTree(pid) {
  if (!pid || !isPidAlive(pid)) return false;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      return true;
    } catch {
      return false;
    }
  }
  try {
    process.kill(pid, 'SIGTERM');
    return true;
  } catch {
    return false;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function stateFileFor(runId) {
  return join(RUNS_ROOT, runId, 'state.json');
}

function loadState(runId) {
  if (!runId) throw new Error('必须指定 --run-id <id>');
  const path = stateFileFor(runId);
  if (!existsSync(path)) {
    throw new Error(`找不到运行状态文件：${path}（请先执行 launch）`);
  }
  return JSON.parse(readFileSync(path, 'utf-8'));
}

function initSeedWorkspace(wsDir) {
  mkdirSync(join(wsDir, 'src'), { recursive: true });
  mkdirSync(join(wsDir, 'docs'), { recursive: true });
  mkdirSync(join(wsDir, 'logs'), { recursive: true });

  const git = (args) =>
    execFileSync('git', ['-c', 'core.quotepath=false', ...args], {
      cwd: wsDir,
      stdio: 'pipe',
      windowsHide: true,
    });

  git(['init', '-b', 'main']);
  git(['config', 'user.name', 'Verify Bot']);
  git(['config', 'user.email', 'verify@better-sidebar.local']);

  writeFileSync(join(wsDir, '.gitignore'), 'logs/\n', 'utf-8');

  writeFileSync(
    join(wsDir, 'README.md'),
    [
      '# Better Sidebar 验证种子项目',
      '',
      '## 核心公式',
      '',
      '能量公式：$E = mc^2$',
      '',
      '## 架构流程图',
      '',
      '```mermaid',
      'flowchart LR',
      '  A["文件树"] --> B["CodeMirror 编辑"]',
      '  B --> C["Git 提交图谱"]',
      '```',
      '',
      '## 待办清单',
      '',
      '- [x] 验证基线准备就绪',
      '- [ ] 完成用户路径验证',
      '',
    ].join('\n'),
    'utf-8',
  );

  writeFileSync(
    join(wsDir, 'src', 'app.ts'),
    [
      'export const APP_TITLE = "Better Sidebar Seed";',
      'export function greet(name: string): string {',
      '  return `Hello, ${name}!`;',
      '}',
      '',
    ].join('\n'),
    'utf-8',
  );

  writeFileSync(
    join(wsDir, 'demo.html'),
    [
      '<!doctype html>',
      '<html lang="zh-CN">',
      '<head><meta charset="utf-8"><title>Sandbox Demo</title></head>',
      '<body>',
      '  <h1 id="heading">HTML 沙箱预览正常</h1>',
      '  <p id="status">等待脚本执行</p>',
      '  <script>document.getElementById("status").textContent = "沙箱脚本已运行";</script>',
      '</body>',
      '</html>',
      '',
    ].join('\n'),
    'utf-8',
  );

  writeFileSync(
    join(wsDir, 'events.jsonl'),
    [
      JSON.stringify({ id: 1, type: 'session_start', note: '验证初始化' }),
      JSON.stringify({ id: 2, type: 'tool_call', tool: 'write_file', target: 'src/app.ts' }),
      JSON.stringify({ id: 3, type: 'done', ok: true }),
      '',
    ].join('\n'),
    'utf-8',
  );

  writeFileSync(
    join(wsDir, 'docs', 'notes.md'),
    '# 开发笔记\n\n包含唯一检索词：`VERIFICATION_NEEDLE_2026`\n',
    'utf-8',
  );

  git(['add', '.']);
  git(['commit', '-m', 'chore: 初始化验证种子仓库']);

  // Create feature branch for multi-lane Git Commit Graph
  git(['checkout', '-b', 'feat/chinese-doc']);
  writeFileSync(
    join(wsDir, '中文说明.md'),
    '# 中文说明\n\n用于验证中文路径在文件树与 Git 历史中的展示。\n',
    'utf-8',
  );
  git(['add', '.']);
  git(['commit', '-m', 'docs: 新增中文说明文档']);

  git(['checkout', 'main']);
  writeFileSync(join(wsDir, 'docs', 'changelog.md'), '# 变更日志\n\n- v0.1.0 初始版本\n', 'utf-8');
  git(['add', '.']);
  git(['commit', '-m', 'docs: 补充主分支变更日志']);

  git(['merge', '--no-ff', 'feat/chinese-doc', '-m', 'Merge branch feat/chinese-doc']);
  git(['tag', 'v0.1.0']);

  // Create > 1.1 MiB log file for Large File Paged Viewer verification
  const line = '2026-12-31T08:00:00Z [INFO] Better Sidebar large log line payload 0123456789abcdef\n';
  writeFileSync(join(wsDir, 'logs', 'large.log'), line.repeat(14500), 'utf-8');

  // Leave 1 unstaged tracked change + 1 untracked file for Git Source Control verification
  writeFileSync(
    join(wsDir, 'src', 'app.ts'),
    [
      'export const APP_TITLE = "Better Sidebar Seed";',
      'export function greet(name: string): string {',
      '  return `你好, ${name}!`;',
      '}',
      '',
    ].join('\n'),
    'utf-8',
  );
  writeFileSync(join(wsDir, 'draft.txt'), '这是一个未跟踪的草稿文件。\n', 'utf-8');
}

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.seq = 1;
    this.pending = new Map();
  }

  async connect() {
    await new Promise((resolveConn, rejectConn) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolveConn());
      ws.addEventListener('error', (ev) => rejectConn(new Error(`CDP 连接失败: ${ev.message || 'unknown'}`)));
      ws.addEventListener('message', (ev) => {
        const msg = JSON.parse(String(ev.data));
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message || JSON.stringify(msg.error)));
          else res(msg.result);
        }
      });
    });
  }

  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evalJson(expression) {
    const out = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (out.exceptionDetails) {
      throw new Error(
        `页面脚本异常: ${out.exceptionDetails.exception?.description || out.exceptionDetails.text}`,
      );
    }
    return out.result?.value;
  }

  close() {
    try {
      this.ws?.close();
    } catch {
      // ignore
    }
  }
}

async function connectPageCdp(cdpPort) {
  const resp = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
  if (!resp.ok) throw new Error(`无法读取 CDP 目标列表 (${resp.status})`);
  const targets = await resp.json();
  const page = targets.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
  if (!page) throw new Error('未找到可用的浏览器页面目标');
  const client = new CdpClient(page.webSocketDebuggerUrl);
  await client.connect();
  return { client, page };
}

function buildLocateElementExpr({ role, name, text }) {
  const params = JSON.stringify({ role: role || '', name: name || '', text: text || '' });
  return `(() => {
    const { role, name, text } = ${params};
    const isVisible = (el) => {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const implicitRole = (el) => {
      const explicit = el.getAttribute('role');
      if (explicit) return explicit;
      const tag = el.tagName.toLowerCase();
      if (tag === 'button') return 'button';
      if (tag === 'a' && el.hasAttribute('href')) return 'link';
      if (tag === 'textarea') return 'textbox';
      if (tag === 'select') return 'combobox';
      if (tag === 'input') {
        const t = (el.getAttribute('type') || 'text').toLowerCase();
        if (t === 'checkbox') return 'checkbox';
        if (t === 'radio') return 'radio';
        if (t === 'submit' || t === 'button') return 'button';
        return 'textbox';
      }
      if (el.isContentEditable) return 'textbox';
      return '';
    };
    const accessibleName = (el) => {
      const aria = el.getAttribute('aria-label');
      if (aria && aria.trim()) return aria.trim();
      const title = el.getAttribute('title');
      const txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
      if (txt) return txt;
      if (title && title.trim()) return title.trim();
      return (el.getAttribute('placeholder') || '').trim();
    };
    const all = Array.from(document.querySelectorAll('*')).filter(isVisible);
    const matches = all.filter((el) => {
      if (role && implicitRole(el) !== role) return false;
      const acc = accessibleName(el);
      if (name) {
        if (acc === name) return true;
        if (acc.includes(name)) return true;
        return false;
      }
      if (text) {
        const raw = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
        return raw.includes(text);
      }
      return true;
    });
    // Prefer exact accessible name match & innermost element
    matches.sort((a, b) => {
      const aExact = name && accessibleName(a) === name ? 0 : 1;
      const bExact = name && accessibleName(b) === name ? 0 : 1;
      if (aExact !== bExact) return aExact - bExact;
      const aTextLen = (a.textContent || '').length;
      const bTextLen = (b.textContent || '').length;
      return aTextLen - bTextLen;
    });
    const el = matches[0];
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const rect = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      role: implicitRole(el),
      name: accessibleName(el),
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
      isContentEditable: Boolean(el.isContentEditable),
    };
  })()`;
}

function resolveEvidencePath(state, rawPath) {
  const target = isAbsolute(rawPath) ? rawPath : join(state.evidenceDir, rawPath);
  mkdirSync(dirname(target), { recursive: true });
  return target;
}

async function cmdLaunch(flags) {
  if (!existsSync(BUILT_MAIN) || !existsSync(BUILT_PUBLIC)) {
    throw new Error('缺少构建产物 dist/plugin/sidecars/workbench/{main.mjs,public/index.html}，请先执行 npm run build');
  }

  const runId = flags['run-id'] || `run-${Date.now()}-${randomBytes(2).toString('hex')}`;
  const runDir = join(RUNS_ROOT, runId);
  const evidenceDir = join(EVIDENCE_ROOT, runId);
  if (existsSync(stateFileFor(runId))) {
    throw new Error(`run-id "${runId}" 已存在，请换一个 run-id 或先执行 cleanup`);
  }

  const dataDir = join(runDir, 'data');
  const workspaceDir = join(runDir, 'seed-workspace');
  const chromeProfileDir = join(runDir, 'chrome-profile');
  const logsDir = join(runDir, 'logs');
  mkdirSync(dataDir, { recursive: true });
  mkdirSync(workspaceDir, { recursive: true });
  mkdirSync(chromeProfileDir, { recursive: true });
  mkdirSync(logsDir, { recursive: true });
  mkdirSync(evidenceDir, { recursive: true });

  initSeedWorkspace(workspaceDir);

  const port = flags.port ? Number(flags.port) : await getFreePort();
  const cdpPort = flags['cdp-port'] ? Number(flags['cdp-port']) : await getFreePort();
  const token = randomBytes(16).toString('hex');
  const browserExe = findBrowserExecutable();

  // Start isolated Sidecar backend in standalone mode (write logs to fd so parent exits cleanly)
  const serverLogPath = join(logsDir, 'sidecar.log');
  const logFd = openSync(serverLogPath, 'a');
  const serverProc = spawn(process.execPath, [BUILT_MAIN], {
    detached: true,
    stdio: ['ignore', logFd, logFd],
    windowsHide: true,
    env: {
      ...process.env,
      BSB_STANDALONE: '1',
      BSB_DEBUG: '1',
      BSB_PORT: String(port),
      ANTIGRAVITY_SIDECAR_UI_TOKEN: token,
      PLUGIN_DATA: dataDir,
      ANTIGRAVITY_CONVERSATION_ID: `verify-conv-${runId}`,
    },
  });
  serverProc.unref();
  closeSync(logFd);

  // Wait for Sidecar readiness (both 401 auth barrier & 200 /api/health)
  const baseUrl = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch(`${baseUrl}/api/health`, {
        headers: { 'X-Sidecar-Token': token },
      });
      if (r.ok) {
        const j = await r.json();
        if (j.ok === true) {
          ready = true;
          break;
        }
      }
    } catch {
      // retry
    }
    await sleep(150);
  }
  if (!ready) {
    killPidTree(serverProc.pid);
    const serverLogs = existsSync(serverLogPath) ? readFileSync(serverLogPath, 'utf-8') : '';
    throw new Error(`Sidecar 启动超时。日志：\n${serverLogs}`);
  }

  // Start isolated headless Chrome pointing at our authenticated URL (passing conversationId just like Antigravity host URL)
  const conversationId = `verify-conv-${runId}`;
  const appUrl = `${baseUrl}/?token=${encodeURIComponent(token)}&conversationId=${encodeURIComponent(conversationId)}`;
  const chromeProc = spawn(
    browserExe,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--window-size=1280,860',
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${chromeProfileDir}`,
      appUrl,
    ],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    },
  );
  chromeProc.unref();

  // Wait for CDP & React mount
  let uiReady = false;
  for (let i = 0; i < 50; i++) {
    try {
      const { client } = await connectPageCdp(cdpPort);
      try {
        const txt = await client.evalJson('document.body?.innerText || ""');
        if (typeof txt === 'string' && txt.includes('Better Sidebar')) {
          // Attach passive runtime error collector for `browser diag` (does not alter app state)
          const diagScript = `(() => {
            if (window.__bsbDiagInstalled) return;
            window.__bsbDiagInstalled = true;
            window.__bsbDiagErrors = window.__bsbDiagErrors || [];
            window.addEventListener('error', (e) => {
              window.__bsbDiagErrors.push({ kind: 'error', message: e.message || String(e.error || 'unknown'), ts: Date.now() });
            });
            window.addEventListener('unhandledrejection', (e) => {
              window.__bsbDiagErrors.push({ kind: 'unhandledrejection', message: String(e.reason || 'unknown'), ts: Date.now() });
            });
          })()`;
          await client.send('Page.enable');
          await client.send('Page.addScriptToEvaluateOnNewDocument', { source: diagScript });
          await client.evalJson(diagScript);
          uiReady = true;
          break;
        }
      } finally {
        client.close();
      }
    } catch {
      // retry
    }
    await sleep(200);
  }
  if (!uiReady) {
    killPidTree(chromeProc.pid);
    killPidTree(serverProc.pid);
    throw new Error('无头浏览器就绪超时，页面未能渲染 Better Sidebar');
  }

  const state = {
    runId,
    createdAt: new Date().toISOString(),
    pid: serverProc.pid,
    chromePid: chromeProc.pid,
    port,
    cdpPort,
    token,
    baseUrl,
    appUrl,
    browserExe,
    runDir,
    dataDir,
    workspaceDir,
    evidenceDir,
    serverLogPath,
    conversationId,
  };
  writeFileSync(stateFileFor(runId), JSON.stringify(state, null, 2), 'utf-8');
  console.log(JSON.stringify(state, null, 2));

  if (flags.hold) {
    // Keep foreground alive for daemon/background runners (prevents Windows Job Object from terminating detached children across turns)
    const timer = setInterval(() => {
      if (!existsSync(stateFileFor(runId)) || !isPidAlive(serverProc.pid)) {
        clearInterval(timer);
        process.exit(0);
      }
    }, 500);
    const stop = () => {
      clearInterval(timer);
      killPidTree(chromeProc.pid);
      killPidTree(serverProc.pid);
      process.exit(0);
    };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }
}

async function cmdDoctor(flags) {
  const state = loadState(flags['run-id']);
  const checks = {
    runId: state.runId,
    sidecarPidAlive: isPidAlive(state.pid),
    chromePidAlive: isPidAlive(state.chromePid),
    unauthRejected401: false,
    healthOk: false,
    dataDirMatched: false,
    seedWorkspaceExists: existsSync(join(state.workspaceDir, '.git')),
    cdpPageReady: false,
    version: null,
  };

  try {
    const unauth = await fetch(`${state.baseUrl}/api/health`);
    checks.unauthRejected401 = unauth.status === 401;
  } catch {
    checks.unauthRejected401 = false;
  }

  try {
    const resp = await fetch(`${state.baseUrl}/api/health`, {
      headers: { 'X-Sidecar-Token': state.token },
    });
    if (resp.ok) {
      const h = await resp.json();
      checks.healthOk = h.ok === true;
      checks.version = h.version;
      checks.dataDirMatched =
        resolve(h.dataDir).toLowerCase() === resolve(state.dataDir).toLowerCase();
    }
  } catch {
    checks.healthOk = false;
  }

  try {
    const { client } = await connectPageCdp(state.cdpPort);
    try {
      const readyState = await client.evalJson('document.readyState');
      const hasRoot = await client.evalJson('Boolean(document.getElementById("root")?.childElementCount)');
      checks.cdpPageReady = readyState === 'complete' && hasRoot === true;
    } finally {
      client.close();
    }
  } catch {
    checks.cdpPageReady = false;
  }

  const allOk =
    checks.sidecarPidAlive &&
    checks.chromePidAlive &&
    checks.unauthRejected401 &&
    checks.healthOk &&
    checks.dataDirMatched &&
    checks.seedWorkspaceExists &&
    checks.cdpPageReady;

  console.log(JSON.stringify({ ok: allOk, checks, workspaceDir: state.workspaceDir, evidenceDir: state.evidenceDir }, null, 2));
  if (!allOk) process.exit(1);
}

const KEY_DEFS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
};

async function dispatchKeyCombo(client, combo) {
  const parts = combo.split('+').map((p) => p.trim());
  let modifiers = 0;
  let mainKey = parts[parts.length - 1];
  for (const mod of parts.slice(0, -1)) {
    const lower = mod.toLowerCase();
    if (lower === 'alt') modifiers |= 1;
    else if (lower === 'ctrl' || lower === 'control') modifiers |= 2;
    else if (lower === 'meta' || lower === 'cmd') modifiers |= 4;
    else if (lower === 'shift') modifiers |= 8;
  }

  const known = KEY_DEFS[mainKey];
  const key = known ? known.key : mainKey;
  const code = known ? known.code : mainKey.length === 1 ? `Key${mainKey.toUpperCase()}` : mainKey;
  const vk = known
    ? known.windowsVirtualKeyCode
    : mainKey.length === 1
      ? mainKey.toUpperCase().charCodeAt(0)
      : 0;

  await client.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    modifiers,
    key,
    code,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk,
  });
  if (mainKey === 'Enter') {
    await client.send('Input.dispatchKeyEvent', {
      type: 'char',
      modifiers,
      text: '\r',
      unmodifiedText: '\r',
    });
  }
  await client.send('Input.dispatchKeyEvent', {
    type: 'keyUp',
    modifiers,
    key,
    code,
    windowsVirtualKeyCode: vk,
    nativeVirtualKeyCode: vk,
  });
}

async function cmdBrowser(subcmd, flags) {
  const state = loadState(flags['run-id']);
  const { client } = await connectPageCdp(state.cdpPort);
  try {
    if (subcmd === 'click') {
      const target = await client.evalJson(
        buildLocateElementExpr({ role: flags.role, name: flags.name, text: flags.text }),
      );
      if (!target) {
        throw new Error(`未找到可点击元素: role=${flags.role || '*'} name=${flags.name || '*'} text=${flags.text || '*'}`);
      }
      await client.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: target.x,
        y: target.y,
      });
      await client.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: target.x,
        y: target.y,
        button: 'left',
        clickCount: 1,
      });
      await client.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: target.x,
        y: target.y,
        button: 'left',
        clickCount: 1,
      });
      await sleep(120);
      console.log(JSON.stringify({ ok: true, action: 'click', target }));
      return;
    }

    if (subcmd === 'fill') {
      const val = flags.value ?? '';
      const target = await client.evalJson(
        buildLocateElementExpr({ role: flags.role || 'textbox', name: flags.name, text: flags.text }),
      );
      if (!target) {
        throw new Error(`未找到可输入元素: role=${flags.role || 'textbox'} name=${flags.name || '*'}`);
      }
      await client.send('Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: target.x,
        y: target.y,
        button: 'left',
        clickCount: 1,
      });
      await client.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: target.x,
        y: target.y,
        button: 'left',
        clickCount: 1,
      });

      if (target.isContentEditable) {
        // Real user keyboard path for CodeMirror / contenteditable
        await dispatchKeyCombo(client, 'Control+a');
        await dispatchKeyCombo(client, 'Backspace');
        await client.send('Input.insertText', { text: String(val) });
      } else {
        await client.evalJson(`(() => {
          const el = document.activeElement;
          if (!el) throw new Error('activeElement missing');
          const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
          if (setter) setter.call(el, ${JSON.stringify(String(val))});
          else el.value = ${JSON.stringify(String(val))};
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        })()`);
      }
      await sleep(120);
      console.log(JSON.stringify({ ok: true, action: 'fill', target, length: String(val).length }));
      return;
    }

    if (subcmd === 'press') {
      if (!flags.key) throw new Error('press 需要 --key <combo>');
      await dispatchKeyCombo(client, String(flags.key));
      await sleep(150);
      console.log(JSON.stringify({ ok: true, action: 'press', key: flags.key }));
      return;
    }

    if (subcmd === 'wait') {
      const timeout = Number(flags.timeout || 8000);
      const start = Date.now();
      while (Date.now() - start < timeout) {
        if (flags.role || flags.name) {
          const found = await client.evalJson(
            buildLocateElementExpr({ role: flags.role, name: flags.name, text: flags.text }),
          );
          if (found) {
            console.log(JSON.stringify({ ok: true, action: 'wait', matched: found, elapsedMs: Date.now() - start }));
            return;
          }
        } else if (flags.text) {
          const ok = await client.evalJson(
            `(document.body?.innerText || "").includes(${JSON.stringify(String(flags.text))})`,
          );
          if (ok) {
            console.log(JSON.stringify({ ok: true, action: 'wait', text: flags.text, elapsedMs: Date.now() - start }));
            return;
          }
        } else {
          throw new Error('wait 需要 --text 或 --role/--name');
        }
        await sleep(150);
      }
      throw new Error(`等待超时 (${timeout}ms): text=${flags.text || ''} role=${flags.role || ''} name=${flags.name || ''}`);
    }

    if (subcmd === 'reload') {
      await client.send('Page.reload', { ignoreCache: false });
      await sleep(600);
      console.log(JSON.stringify({ ok: true, action: 'reload' }));
      return;
    }

    if (subcmd === 'snapshot') {
      const outPath = resolveEvidencePath(state, flags.path || 'snapshot.aria.txt');
      await client.send('Accessibility.enable');
      const { nodes } = await client.send('Accessibility.getFullAXTree');
      const byId = new Map(nodes.map((n) => [n.nodeId, n]));
      const lines = [];
      const walk = (node, depth) => {
        if (!node) return;
        const role = node.role?.value || '';
        const name = node.name?.value || '';
        const ignored = Boolean(node.ignored);
        if (!ignored && role && role !== 'none' && role !== 'generic') {
          const indent = '  '.repeat(Math.min(depth, 10));
          const val = node.value?.value ? ` value=${JSON.stringify(node.value.value)}` : '';
          lines.push(`${indent}- ${role}${name ? ` ${JSON.stringify(name)}` : ''}${val}`);
        }
        for (const cid of node.childIds || []) {
          walk(byId.get(cid), ignored || role === 'generic' ? depth : depth + 1);
        }
      };
      walk(nodes[0], 0);
      const header = `# ARIA Snapshot\n# runId: ${state.runId}\n# url: ${state.baseUrl}\n# capturedAt: ${new Date().toISOString()}\n\n`;
      writeFileSync(outPath, header + lines.join('\n') + '\n', 'utf-8');
      console.log(JSON.stringify({ ok: true, action: 'snapshot', path: outPath, lines: lines.length }));
      return;
    }

    if (subcmd === 'screenshot') {
      const outPath = resolveEvidencePath(state, flags.path || 'screenshot.png');
      const res = await client.send('Page.captureScreenshot', { format: 'png' });
      const buf = Buffer.from(res.data, 'base64');
      writeFileSync(outPath, buf);
      console.log(JSON.stringify({ ok: true, action: 'screenshot', path: outPath, bytes: buf.length }));
      return;
    }

    if (subcmd === 'text') {
      const txt = await client.evalJson('(document.body?.innerText || "").slice(0, 4000)');
      console.log(txt);
      return;
    }

    if (subcmd === 'diag') {
      const tailLines = Math.max(1, Number(flags.tail || 30));
      const pageDiag = await client.evalJson(`(() => {
        const urlObj = new URL(location.href);
        if (urlObj.searchParams.has('token')) urlObj.searchParams.set('token', '***');
        const activeTabs = Array.from(document.querySelectorAll('[role="tab"][aria-selected="true"]'))
          .map((el) => (el.getAttribute('aria-label') || el.textContent || '').replace(/\\s+/g, ' ').trim())
          .filter(Boolean);
        const alerts = Array.from(document.querySelectorAll('[role="alert"], [role="status"]'))
          .map((el) => (el.textContent || '').replace(/\\s+/g, ' ').trim())
          .filter(Boolean);
        const failedResources = performance
          .getEntriesByType('resource')
          .filter((e) => typeof e.responseStatus === 'number' && e.responseStatus >= 400)
          .slice(-20)
          .map((e) => ({
            name: String(e.name).replace(/token=[^&]+/g, 'token=***'),
            status: e.responseStatus,
            initiatorType: e.initiatorType,
          }));
        return {
          url: urlObj.toString(),
          title: document.title,
          readyState: document.readyState,
          activeTabs,
          alerts,
          pageErrors: Array.isArray(window.__bsbDiagErrors) ? window.__bsbDiagErrors.slice(-20) : [],
          failedResources,
        };
      })()`);

      const logPath = state.serverLogPath || join(state.runDir, 'logs', 'sidecar.log');
      const sidecarLogTail = existsSync(logPath)
        ? readFileSync(logPath, 'utf-8').trimEnd().split(/\r?\n/).slice(-tailLines)
        : [];

      console.log(
        JSON.stringify(
          {
            ok: true,
            action: 'diag',
            runId: state.runId,
            page: pageDiag,
            sidecarLogPath: logPath,
            sidecarLogTail,
          },
          null,
          2,
        ),
      );
      return;
    }

    throw new Error(`未知 browser 子命令：${subcmd}`);
  } finally {
    client.close();
  }
}

async function cmdApi(flags) {
  const state = loadState(flags['run-id']);
  const method = String(flags.method || 'GET').toUpperCase();
  const apiPath = String(flags.path || '/api/health');
  const url = `${state.baseUrl}${apiPath.startsWith('/') ? apiPath : '/' + apiPath}`;
  const resp = await fetch(url, {
    method,
    headers: {
      'X-Sidecar-Token': state.token,
      ...(flags.body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: flags.body ? String(flags.body) : undefined,
  });
  const text = await resp.text();
  const out = { status: resp.status, ok: resp.ok, body: text };
  try {
    out.body = JSON.parse(text);
  } catch {
    // keep raw text
  }
  console.log(JSON.stringify(out, null, 2));
  if (!resp.ok) process.exit(1);
}

async function cmdHookTest(flags) {
  const state = loadState(flags['run-id']);
  const relFile = String(flags.file || 'src/app.ts');
  const convId = String(flags['conversation-id'] || state.conversationId);
  const absTarget = join(state.workspaceDir, relFile);

  const proc = spawn(process.execPath, [BUILT_HOOK], {
    env: { ...process.env, PLUGIN_DATA: state.dataDir },
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '';
  let stderr = '';
  proc.stdout.on('data', (d) => { stdout += d.toString('utf-8'); });
  proc.stderr.on('data', (d) => { stderr += d.toString('utf-8'); });
  proc.stdin.end(
    JSON.stringify({
      hook_event_name: 'PostToolUse',
      session_id: convId,
      cwd: state.workspaceDir,
      tool_name: 'edit_file',
      tool_input: { Path: absTarget },
    }),
  );
  const exitCode = await new Promise((res) => proc.on('exit', res));
  const logFile = join(state.dataDir, 'ai-edits', `${convId}.jsonl`);
  const logged = existsSync(logFile) ? readFileSync(logFile, 'utf-8').trim() : '';
  let loggedMatched = false;
  if (logged) {
    try {
      const lastEntry = JSON.parse(logged.split(/\r?\n/).pop() || '{}');
      loggedMatched = String(lastEntry.path || '').replace(/\\/g, '/').endsWith(relFile.replace(/\\/g, '/'));
    } catch {
      loggedMatched = false;
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: exitCode === 0 && stdout === '' && loggedMatched,
        exitCode,
        stdout,
        stderr,
        logFile,
        logged,
      },
      null,
      2,
    ),
  );
  if (exitCode !== 0 || stdout !== '') process.exit(1);
}

function listFilesRecursive(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  const walk = (d) => {
    for (const ent of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, ent.name);
      if (ent.isDirectory()) walk(full);
      else out.push({ path: full, bytes: statSync(full).size });
    }
  };
  walk(dir);
  return out;
}

async function cmdCleanup(flags) {
  const state = loadState(flags['run-id']);
  const killedChrome = killPidTree(state.chromePid);
  const killedSidecar = killPidTree(state.pid);

  // Brief settle for Windows file handle release
  await sleep(400);

  let removedRunDir = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      rmSync(state.runDir, { recursive: true, force: true });
      removedRunDir = !existsSync(state.runDir);
      if (removedRunDir) break;
    } catch {
      await sleep(300);
    }
  }

  // Evidence directory MUST NEVER be deleted by cleanup
  const retainedEvidence = listFilesRecursive(state.evidenceDir);
  console.log(
    JSON.stringify(
      {
        ok: removedRunDir,
        runId: state.runId,
        killedChrome,
        killedSidecar,
        removedRunDir,
        evidenceDir: state.evidenceDir,
        retainedEvidence,
      },
      null,
      2,
    ),
  );
  if (!removedRunDir) process.exit(1);
}

function printUsage() {
  console.log(`用法: node .agents/skills/verify-better-sidebar/scripts/control-bsb.mjs <子命令> [选项]

子命令：
  launch [--run-id <id>] [--port <n>] [--cdp-port <n>] [--hold]
      初始化一次性种子 Git 仓库，启用 BSB_DEBUG=1 拉起独立 Sidecar 与无头 Chrome，输出 JSON 状态。
      跨多轮工具调用时（如 Windows Job Object 回收子进程）配合后台常驻模式传 --hold。

  doctor --run-id <id>
      只读健康检查：进程存活、401 鉴权拦截、/api/health、dataDir 隔离、种子仓库与 CDP 页面就绪。

  browser <action> --run-id <id> [选项]
      click       --role <role> --name <label> | --text <str>          真实鼠标点击元素
      fill        [--role <role>] --name <label> --value <str>         输入框或 CodeMirror 输入
      press       --key <combo>                                        快捷键（Enter / Alt+p / Control+s 等）
      wait        --text <str> | --role <role> --name <label> [--timeout 8000]  条件等待
      reload                                                           刷新当前页面（验证持久化恢复）
      snapshot    [--path <relOrAbsPath>]                              保存完整 ARIA 树快照到 .verify-evidence/<id>/
      screenshot  [--path <relOrAbsPath>]                              保存真实浏览器 PNG 截图到 .verify-evidence/<id>/
      text                                                             读取当前页面可见文本（前 4000 字符）
      diag        [--tail 30]                                          只读诊断：页面状态、未捕获错误、失败资源与 sidecar.log 尾部

  api --run-id <id> [--method GET|POST|PUT] --path "/api/..." [--body "<json>"]
      带 X-Sidecar-Token 令牌调用 Sidecar API，用于第二视角验证落盘与副作用。

  hook-test --run-id <id> --file "<relPath>" [--conversation-id "<id>"]
      驱动真实 PostToolUse Hook 脚本（track-ai-edits.mjs），核验 exitCode=0、空 stdout 与 JSONL 落盘。

  cleanup --run-id <id>
      精准按 PID 树停止本次 Sidecar/Chrome 进程并清理 .verify-runs/<id>/，完整保留 .verify-evidence/<id>/。`);
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const cmd = positional[0];
  if (!cmd || cmd === 'help' || flags.help) {
    printUsage();
    return;
  }
  if (cmd === 'launch') return cmdLaunch(flags);
  if (cmd === 'doctor') return cmdDoctor(flags);
  if (cmd === 'browser') return cmdBrowser(positional[1], flags);
  if (cmd === 'api') return cmdApi(flags);
  if (cmd === 'hook-test') return cmdHookTest(flags);
  if (cmd === 'cleanup') return cmdCleanup(flags);
  throw new Error(`未知命令: ${cmd}`);
}

main().catch((err) => {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  process.exit(1);
});
