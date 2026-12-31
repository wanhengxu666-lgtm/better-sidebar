import { existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, resolve } from 'node:path';
import type {
  BetterSidebarSettingsPatch,
  HealthResponse,
  WorkspaceState,
} from '../shared/types.js';
import { ConfigStore } from './config.js';
import {
  buildZipArchive,
  createFsEntry,
  deleteFsEntry,
  renameFsEntry,
  saveUploadedFiles,
  type UploadedFilePayload,
} from './fs/fs-ops.js';
import {
  FileConflictError,
  readFileDetailed,
  readLargeFilePage,
  writeFilePreservingFormat,
} from './fs/fs-read-write.js';
import { searchWorkspaceFiles, searchWorkspaceText } from './fs/fs-search.js';
import { buildGitStatusRollup, listDirectoryTree } from './fs/fs-tree.js';
import { HtmlPreviewRegistry } from './fs/html-preview.js';
import { getMimeTypeForExt } from './fs/mime.js';
import { detectExternalApps, launchExternalApp } from './fs/open-external.js';
import { PathAccessError, resolveSafePath } from './fs/path-security.js';
import { suggestCommitMessage } from './git/commit-suggest.js';
import {
  getGitCommitDetail,
  getGitCommitFileContent,
  getGitCommitFileDiff,
  getGitGraph,
} from './git/git-graph.js';
import {
  gitCommitChanges,
  gitDiscardFiles,
  gitInitRepo,
  gitStageFiles,
  gitUnstageFiles,
} from './git/git-ops.js';
import {
  discoverGitRepos,
  getFileGitChangedLines,
  getGitDiffForFile,
  getGitStatus,
  getWorkspaceGitFileStatusMap,
} from './git/git-status.js';
import { getSessionAiEdits } from './session/ai-edits.js';
import { WsHub } from './ws-hub.js';

const MAX_JSON_BODY_BYTES = 80 * 1024 * 1024; // 80 MiB (supports drag-drop batch uploads)

const HASHED_ASSET_RE = /^assets\/.+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/i;
const STATIC_ASSET_EXTS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.map',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.eot',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.wasm',
  '.json',
]);

function isStaticAssetPathname(pathname: string): boolean {
  if (pathname.startsWith('/assets/')) return true;
  const ext = extname(pathname).toLowerCase();
  return Boolean(ext && ext !== '.html' && ext !== '.htm' && STATIC_ASSET_EXTS.has(ext));
}

export interface WorkbenchServerOptions {
  publicDir: string;
  dataDir?: string;
  brainDir?: string;
  expectedToken?: string;
  version?: string;
}

export interface WorkbenchServerContext {
  configStore: ConfigStore;
  wsHub: WsHub;
  htmlPreviews: HtmlPreviewRegistry;
  handleRequest: (req: IncomingMessage, res: ServerResponse) => Promise<boolean>;
  close: () => void;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(payload));
}

async function readJsonBody<T = Record<string, unknown>>(req: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > MAX_JSON_BODY_BYTES) {
      throw new PathAccessError('请求体超过 80 MiB 上限', 413);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

function validateToken(req: IncomingMessage, url: URL, expectedToken?: string): boolean {
  if (!expectedToken) return true;
  const headerToken = req.headers['x-sidecar-token'];
  const provided =
    (typeof headerToken === 'string' ? headerToken : undefined) ??
    url.searchParams.get('token') ??
    undefined;
  return provided === expectedToken;
}

export function createWorkbenchContext(options: WorkbenchServerOptions): WorkbenchServerContext {
  const detectedApps = detectExternalApps();
  const configStore = new ConfigStore(options.dataDir, detectedApps);
  const wsHub = new WsHub(options.expectedToken);
  const htmlPreviews = new HtmlPreviewRegistry();
  const publicDir = resolve(options.publicDir);
  const version = options.version ?? '0.1.0';

  const serveStatic = (pathname: string, method: string, res: ServerResponse): boolean => {
    if (!existsSync(publicDir)) return false;
    const targetRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const candidate = resolve(publicDir, targetRel);
    // Strict containment inside publicDir
    if (
      candidate.toLowerCase() !== publicDir.toLowerCase() &&
      !candidate.toLowerCase().startsWith(publicDir.toLowerCase() + (process.platform === 'win32' ? '\\' : '/'))
    ) {
      return false;
    }
    if (!existsSync(candidate) || !statSync(candidate).isFile()) {
      return false;
    }
    const ext = extname(candidate).toLowerCase();
    const isHashedAsset = HASHED_ASSET_RE.test(targetRel.replace(/\\/g, '/'));
    const body = readFileSync(candidate);
    res.writeHead(200, {
      'Content-Type': getMimeTypeForExt(ext),
      'Content-Length': String(body.length),
      'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(method === 'HEAD' ? undefined : body);
    return true;
  };

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const method = (req.method ?? 'GET').toUpperCase();
    const pathname = url.pathname;

    // Leave /preload.js and /_sidecar/* to the Antigravity Sidecar SDK listener
    if (pathname === '/preload.js' || pathname.startsWith('/_sidecar/')) {
      return false;
    }

    // HTML sandbox iframe assets: previewId itself is an unguessable 96-bit capability token
    if (method === 'GET' && pathname.startsWith('/api/preview/html/')) {
      const rest = pathname.slice('/api/preview/html/'.length);
      const slashIdx = rest.indexOf('/');
      const previewId = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
      const subPath = slashIdx >= 0 ? rest.slice(slashIdx + 1) : '';
      const asset = htmlPreviews.resolveAsset(previewId, subPath, configStore.getPublicSettings());
      if (!asset) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('预览资源不存在或已过期');
        return true;
      }
      res.writeHead(200, {
        'Content-Type': asset.contentType,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(asset.body);
      return true;
    }

    // API endpoints: require X-Sidecar-Token for ALL methods (GET + POST + PUT)
    if (pathname.startsWith('/api/')) {
      const debugLog = process.env.BSB_DEBUG === '1';
      const startMs = debugLog ? Date.now() : 0;
      if (debugLog) {
        res.once('finish', () => {
          console.log(`[api] ${method} ${pathname} ${res.statusCode} ${Date.now() - startMs}ms`);
        });
      }

      if (!validateToken(req, url, options.expectedToken)) {
        sendJson(res, 401, { error: 'unauthorized' });
        return true;
      }

      try {
        await dispatchApi(method, pathname, url, req, res);
      } catch (err: unknown) {
        if (err instanceof FileConflictError) {
          sendJson(res, 409, {
            error: err.message,
            code: 'CONFLICT',
            currentHash: err.currentHash,
            currentMtimeMs: err.currentMtimeMs,
          });
        } else if (err instanceof PathAccessError) {
          sendJson(res, err.statusCode, { error: err.message });
        } else {
          const message = err instanceof Error ? err.message : String(err);
          if (debugLog) {
            console.error(`[api:error] ${method} ${pathname}: ${message}`);
          }
          sendJson(res, 500, {
            error: message,
          });
        }
      }
      return true;
    }

    // Static assets & SPA index (never fall back missing static assets to index.html)
    if (method === 'GET' || method === 'HEAD') {
      if (serveStatic(pathname, method, res)) return true;
      const assetIdx = pathname.indexOf('/assets/');
      if (assetIdx > 0 && serveStatic(pathname.slice(assetIdx), method, res)) return true;
      if (!isStaticAssetPathname(pathname) && serveStatic('/index.html', method, res)) return true;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return true;
  };

  const dispatchApi = async (
    method: string,
    pathname: string,
    url: URL,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    const settings = configStore.getPublicSettings();

    // --- Health ---
    if (method === 'GET' && pathname === '/api/health') {
      const payload: HealthResponse = {
        ok: true,
        version,
        platform: process.platform,
        dataDir: configStore.dataDir,
        detectedApps,
        recentWorkspaces: configStore.getRecentWorkspaces(),
        activeConversationId: process.env.ANTIGRAVITY_CONVERSATION_ID || null,
      };
      sendJson(res, 200, payload);
      return;
    }

    // --- Settings ---
    if (method === 'GET' && pathname === '/api/settings') {
      sendJson(res, 200, settings);
      return;
    }
    if (method === 'PUT' && pathname === '/api/settings') {
      const patch = await readJsonBody<BetterSidebarSettingsPatch>(req);
      const updated = configStore.updateSettings(patch);
      sendJson(res, 200, updated);
      return;
    }

    // --- Workspace State ---
    if (method === 'GET' && pathname === '/api/state') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const state = workspace ? configStore.getWorkspaceState(workspace) : null;
      sendJson(res, 200, {
        state,
        recentWorkspaces: configStore.getRecentWorkspaces(),
      });
      return;
    }
    if (method === 'PUT' && pathname === '/api/state') {
      const body = await readJsonBody<WorkspaceState>(req);
      if (!body.workspace) {
        sendJson(res, 400, { error: '缺少 workspace 参数' });
        return;
      }
      const saved = configStore.saveWorkspaceState(body);
      sendJson(res, 200, saved);
      return;
    }

    // --- Validate workspace existence helper ---
    if (method === 'POST' && pathname === '/api/workspace/validate') {
      const body = await readJsonBody<{ path?: string }>(req);
      const target = (body.path ?? '').trim();
      if (!target || !existsSync(target) || !statSync(target).isDirectory()) {
        sendJson(res, 400, { error: '目录不存在或不是有效文件夹' });
        return;
      }
      const canonical = resolve(target);
      const recent = configStore.recordRecentWorkspace(canonical);
      sendJson(res, 200, { workspace: canonical, recentWorkspaces: recent });
      return;
    }

    // --- File System ---
    if (method === 'GET' && pathname === '/api/fs/tree') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const dir = url.searchParams.get('dir') ?? '';
      const showHiddenParam = url.searchParams.get('showHidden');
      const showHiddenAndIgnored =
        showHiddenParam !== null ? showHiddenParam === 'true' : settings.showHiddenAndIgnored;

      const safe = resolveSafePath(workspace, dir || '.', settings);
      const rawStatuses = await getWorkspaceGitFileStatusMap(safe.workspaceRoot);
      const rollup = buildGitStatusRollup(rawStatuses);
      const tree = listDirectoryTree({
        workspaceRoot: safe.workspaceRoot,
        dirAbsPath: safe.absPath,
        dirRelPath: safe.relPath,
        excludeGlobs: settings.excludeGlobs,
        showHiddenAndIgnored,
        gitStatuses: rollup,
      });
      sendJson(res, 200, tree);
      return;
    }

    if (method === 'GET' && pathname === '/api/fs/read') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const filePath = url.searchParams.get('path') ?? '';
      const safe = resolveSafePath(workspace, filePath, settings);
      const result = readFileDetailed(safe.absPath, safe.relPath, settings.largeFileThresholdBytes);
      if (!result.isBinary && !result.tooLarge) {
        try {
          const gitStatus = await getGitStatus(safe.workspaceRoot);
          if (gitStatus.isRepo) {
            result.gitChangedLines = await getFileGitChangedLines(gitStatus.repoRoot, safe.relPath);
          }
        } catch {
          // ignore git gutter failure
        }
      }
      sendJson(res, 200, result);
      return;
    }

    if (method === 'GET' && pathname === '/api/fs/read-page') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const filePath = url.searchParams.get('path') ?? '';
      const offset = Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0;
      const chunk = Number.parseInt(url.searchParams.get('chunk') ?? '65536', 10) || 65536;
      const safe = resolveSafePath(workspace, filePath, settings);
      const page = readLargeFilePage(safe.absPath, safe.relPath, offset, chunk);
      sendJson(res, 200, page);
      return;
    }

    if (method === 'POST' && pathname === '/api/fs/write') {
      const body = await readJsonBody<{
        workspace: string;
        path: string;
        content: string;
        expectedHash?: string;
        force?: boolean;
        eol?: '\r\n' | '\n';
        hasBom?: boolean;
      }>(req);
      const safe = resolveSafePath(body.workspace, body.path, settings);
      const result = writeFilePreservingFormat(safe.absPath, safe.relPath, body.content ?? '', {
        expectedHash: body.expectedHash,
        force: body.force,
        preferredEol: body.eol,
        preferredBom: body.hasBom,
      });
      sendJson(res, 200, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/fs/create') {
      const body = await readJsonBody<{ workspace: string; path: string; kind: 'file' | 'dir' }>(req);
      const created = createFsEntry(body.workspace, body.path, body.kind ?? 'file', settings);
      sendJson(res, 200, created);
      return;
    }

    if (method === 'POST' && pathname === '/api/fs/rename') {
      const body = await readJsonBody<{ workspace: string; from: string; to: string }>(req);
      const renamed = renameFsEntry(body.workspace, body.from, body.to, settings);
      sendJson(res, 200, renamed);
      return;
    }

    if (method === 'POST' && pathname === '/api/fs/delete') {
      const body = await readJsonBody<{ workspace: string; path: string; permanent?: boolean }>(req);
      const deleted = await deleteFsEntry(body.workspace, body.path, settings, {
        permanent: Boolean(body.permanent),
      });
      sendJson(res, 200, deleted);
      return;
    }

    if (method === 'POST' && pathname === '/api/fs/upload') {
      const body = await readJsonBody<{
        workspace: string;
        targetDir?: string;
        files: UploadedFilePayload[];
      }>(req);
      const uploaded = saveUploadedFiles(
        body.workspace,
        body.targetDir ?? '',
        Array.isArray(body.files) ? body.files : [],
        settings,
      );
      sendJson(res, 200, uploaded);
      return;
    }

    if (method === 'POST' && pathname === '/api/fs/zip') {
      const body = await readJsonBody<{ workspace: string; paths: string[] }>(req);
      const archive = buildZipArchive(
        body.workspace,
        Array.isArray(body.paths) ? body.paths : [],
        settings,
      );
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(archive.filename)}`,
        'Content-Length': String(archive.buffer.length),
        'Cache-Control': 'no-store',
      });
      res.end(archive.buffer);
      return;
    }

    if (method === 'POST' && pathname === '/api/fs/open-external') {
      const body = await readJsonBody<{
        workspace: string;
        path: string;
        appId: string;
        line?: number;
      }>(req);
      const safe = resolveSafePath(body.workspace, body.path || '.', settings);
      const app =
        settings.openWithApps.find((a) => a.id === body.appId) ??
        detectedApps.find((a) => a.id === body.appId);
      if (!app) {
        sendJson(res, 404, { error: `未找到外部应用配置：${body.appId}` });
        return;
      }
      const launched = launchExternalApp(app, safe.absPath, body.line ?? 1);
      sendJson(res, 200, launched);
      return;
    }

    if (method === 'POST' && pathname === '/api/preview/html/register') {
      const body = await readJsonBody<{ workspace: string; path: string }>(req);
      const reg = htmlPreviews.register(body.workspace, body.path, settings);
      sendJson(res, 200, reg);
      return;
    }

    // --- Search ---
    if (method === 'GET' && pathname === '/api/search/files') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const q = url.searchParams.get('q') ?? '';
      const limit = Number.parseInt(url.searchParams.get('limit') ?? '100', 10) || 100;
      const safe = resolveSafePath(workspace, '.', settings);
      const files = searchWorkspaceFiles({
        workspaceRoot: safe.workspaceRoot,
        query: q,
        excludeGlobs: settings.excludeGlobs,
        showHiddenAndIgnored: settings.showHiddenAndIgnored,
        limit,
      });
      sendJson(res, 200, { files });
      return;
    }

    if (method === 'GET' && pathname === '/api/search/text') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const q = url.searchParams.get('q') ?? '';
      const isRegex = url.searchParams.get('regex') === 'true';
      const caseSensitive = url.searchParams.get('caseSensitive') === 'true';
      const includeIgnored = url.searchParams.get('includeIgnored') === 'true';
      const limit = Number.parseInt(url.searchParams.get('limit') ?? '300', 10) || 300;
      const safe = resolveSafePath(workspace, '.', settings);
      const result = await searchWorkspaceText({
        workspaceRoot: safe.workspaceRoot,
        query: q,
        isRegex,
        caseSensitive,
        excludeGlobs: settings.excludeGlobs,
        showHiddenAndIgnored: includeIgnored,
        limit,
      });
      sendJson(res, 200, result);
      return;
    }

    // --- Git (strictly local safe ops + read-only graph) ---
    if (method === 'GET' && pathname === '/api/git/repos') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const safe = resolveSafePath(workspace, '.', settings);
      const repos = await discoverGitRepos(safe.workspaceRoot, settings.excludeGlobs);
      sendJson(res, 200, { repos });
      return;
    }

    if (method === 'GET' && pathname === '/api/git/status') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const repoRoot = url.searchParams.get('repoRoot') ?? workspace;
      const safe = resolveSafePath(workspace || repoRoot, repoRoot || '.', settings);
      const status = await getGitStatus(safe.absPath);
      sendJson(res, 200, status);
      return;
    }

    if (method === 'GET' && pathname === '/api/git/diff') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const repoRoot = url.searchParams.get('repoRoot') ?? workspace;
      const filePath = url.searchParams.get('path') ?? '';
      const staged = url.searchParams.get('staged') === 'true';
      const safe = resolveSafePath(workspace || repoRoot, repoRoot || '.', settings);
      const diff = await getGitDiffForFile(safe.absPath, filePath, staged);
      sendJson(res, 200, diff);
      return;
    }

    if (method === 'POST' && pathname === '/api/git/stage') {
      const body = await readJsonBody<{ workspace?: string; repoRoot: string; paths?: string[] }>(req);
      const safe = resolveSafePath(body.workspace || body.repoRoot, body.repoRoot, settings);
      await gitStageFiles(safe.absPath, body.paths ?? []);
      sendJson(res, 200, await getGitStatus(safe.absPath));
      return;
    }

    if (method === 'POST' && pathname === '/api/git/unstage') {
      const body = await readJsonBody<{ workspace?: string; repoRoot: string; paths?: string[] }>(req);
      const safe = resolveSafePath(body.workspace || body.repoRoot, body.repoRoot, settings);
      await gitUnstageFiles(safe.absPath, body.paths ?? []);
      sendJson(res, 200, await getGitStatus(safe.absPath));
      return;
    }

    if (method === 'POST' && pathname === '/api/git/discard') {
      const body = await readJsonBody<{ workspace?: string; repoRoot: string; paths?: string[] }>(req);
      const safe = resolveSafePath(body.workspace || body.repoRoot, body.repoRoot, settings);
      const resDiscard = await gitDiscardFiles(safe.absPath, body.paths ?? [], settings);
      sendJson(res, 200, { ...resDiscard, status: await getGitStatus(safe.absPath) });
      return;
    }

    if (method === 'POST' && pathname === '/api/git/commit') {
      const body = await readJsonBody<{ workspace?: string; repoRoot: string; message: string }>(req);
      const safe = resolveSafePath(body.workspace || body.repoRoot, body.repoRoot, settings);
      const committed = await gitCommitChanges(safe.absPath, body.message);
      sendJson(res, 200, { ...committed, status: await getGitStatus(safe.absPath) });
      return;
    }

    if (method === 'POST' && pathname === '/api/git/init') {
      const body = await readJsonBody<{ workspace: string }>(req);
      const safe = resolveSafePath(body.workspace, '.', settings);
      await gitInitRepo(safe.absPath);
      sendJson(res, 200, await getGitStatus(safe.absPath));
      return;
    }

    if (method === 'POST' && pathname === '/api/git/suggest-message') {
      const body = await readJsonBody<{
        workspace?: string;
        repoRoot: string;
        mode?: 'auto' | 'local' | 'ai';
      }>(req);
      const safe = resolveSafePath(body.workspace || body.repoRoot, body.repoRoot, settings);
      const suggestion = await suggestCommitMessage(safe.absPath, configStore, body.mode ?? 'auto');
      sendJson(res, 200, suggestion);
      return;
    }

    if (method === 'GET' && pathname === '/api/git/graph') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const repoRoot = url.searchParams.get('repoRoot') ?? workspace;
      const branch = url.searchParams.get('branch') ?? undefined;
      const author = url.searchParams.get('author') ?? undefined;
      const search = url.searchParams.get('search') ?? undefined;
      const skip = Number.parseInt(url.searchParams.get('skip') ?? '0', 10) || 0;
      const limit = Number.parseInt(url.searchParams.get('limit') ?? '80', 10) || 80;
      const safe = resolveSafePath(workspace || repoRoot, repoRoot || '.', settings);
      const graph = await getGitGraph({
        repoRoot: safe.absPath,
        branch,
        author,
        search,
        skip,
        limit,
      });
      sendJson(res, 200, graph);
      return;
    }

    if (method === 'GET' && pathname === '/api/git/commit') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const repoRoot = url.searchParams.get('repoRoot') ?? workspace;
      const hash = url.searchParams.get('hash') ?? '';
      const safe = resolveSafePath(workspace || repoRoot, repoRoot || '.', settings);
      const detail = await getGitCommitDetail(safe.absPath, hash);
      sendJson(res, 200, detail);
      return;
    }

    if (method === 'GET' && pathname === '/api/git/commit-file') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const repoRoot = url.searchParams.get('repoRoot') ?? workspace;
      const hash = url.searchParams.get('hash') ?? '';
      const filePath = url.searchParams.get('path') ?? '';
      const mode = url.searchParams.get('mode') ?? 'diff';
      const safe = resolveSafePath(workspace || repoRoot, repoRoot || '.', settings);
      if (mode === 'content') {
        const content = await getGitCommitFileContent(safe.absPath, hash, filePath);
        sendJson(res, 200, content);
      } else {
        const diff = await getGitCommitFileDiff(safe.absPath, hash, filePath);
        sendJson(res, 200, diff);
      }
      return;
    }

    // --- Session AI edits ---
    if (method === 'GET' && pathname === '/api/session/ai-edits') {
      const workspace = url.searchParams.get('workspace') ?? '';
      const conversationId =
        url.searchParams.get('conversationId') || process.env.ANTIGRAVITY_CONVERSATION_ID || '';
      const safe = resolveSafePath(workspace, '.', settings);
      const edits = getSessionAiEdits({
        aiEditsDir: configStore.aiEditsDir,
        conversationId,
        workspaceRoot: safe.workspaceRoot,
        brainDir: options.brainDir,
      });
      sendJson(res, 200, edits);
      return;
    }

    sendJson(res, 404, { error: `未知接口：${method} ${pathname}` });
  };

  return {
    configStore,
    wsHub,
    htmlPreviews,
    handleRequest,
    close: () => {
      wsHub.close();
    },
  };
}

export function resolvePublicDir(metaUrlDir: string): string {
  const candidates = [
    join(metaUrlDir, 'public'),
    resolve(metaUrlDir, '..', '..', 'dist', 'client'),
  ];
  for (const dir of candidates) {
    if (existsSync(join(dir, 'index.html'))) return dir;
  }
  return candidates[0];
}
