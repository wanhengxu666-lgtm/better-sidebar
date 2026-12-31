import type {
  AiEditsResponse,
  BetterSidebarSettings,
  BetterSidebarSettingsPatch,
  FilePageResult,
  FileReadResult,
  FileTreeResponse,
  FileWriteResult,
  GitCommitDetail,
  GitDiffFile,
  GitGraphResponse,
  GitRepoInfo,
  GitStatusResponse,
  HealthResponse,
  SearchFileResult,
  SearchTextResponse,
  WorkspaceState,
  WsServerEvent,
} from '../../shared/types.js';
import { getSidecarApi, getSidecarToken } from './host-bridge.js';

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: Record<string, unknown>;
  constructor(message: string, status: number, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function rawFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const api = getSidecarApi();
  if (api?.fetch) {
    return api.fetch(url, options);
  }
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  const token = getSidecarToken();
  if (token) headers.set('X-Sidecar-Token', token);
  return fetch(url, { ...options, headers });
}

async function requestJson<T>(url: string, options?: RequestInit): Promise<T> {
  const resp = await rawFetch(url, options);
  const text = await resp.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // non-json error text
  }
  if (!resp.ok) {
    throw new ApiError(
      (typeof parsed.error === 'string' ? parsed.error : text) || `请求失败 (${resp.status})`,
      resp.status,
      typeof parsed.code === 'string' ? parsed.code : undefined,
      parsed,
    );
  }
  return parsed as T;
}

function qs(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') {
      sp.set(k, String(v));
    }
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export const apiClient = {
  health: () => requestJson<HealthResponse>('/api/health'),

  getSettings: () => requestJson<BetterSidebarSettings>('/api/settings'),
  updateSettings: (patch: BetterSidebarSettingsPatch) =>
    requestJson<BetterSidebarSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  getState: (workspace: string) =>
    requestJson<{ state: WorkspaceState | null; recentWorkspaces: string[] }>(
      `/api/state${qs({ workspace })}`,
    ),
  saveState: (state: WorkspaceState) =>
    requestJson<WorkspaceState>('/api/state', {
      method: 'PUT',
      body: JSON.stringify(state),
    }),
  validateWorkspace: (path: string) =>
    requestJson<{ workspace: string; recentWorkspaces: string[] }>('/api/workspace/validate', {
      method: 'POST',
      body: JSON.stringify({ path }),
    }),

  getTree: (workspace: string, dir = '', showHidden?: boolean) =>
    requestJson<FileTreeResponse>(
      `/api/fs/tree${qs({ workspace, dir, showHidden: showHidden === undefined ? undefined : String(showHidden) })}`,
    ),
  readFile: (workspace: string, path: string) =>
    requestJson<FileReadResult>(`/api/fs/read${qs({ workspace, path })}`),
  readFilePage: (workspace: string, path: string, offset = 0, chunk = 65536) =>
    requestJson<FilePageResult>(`/api/fs/read-page${qs({ workspace, path, offset, chunk })}`),
  writeFile: (payload: {
    workspace: string;
    path: string;
    content: string;
    expectedHash?: string;
    force?: boolean;
    eol?: '\r\n' | '\n';
    hasBom?: boolean;
  }) =>
    requestJson<FileWriteResult>('/api/fs/write', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createEntry: (workspace: string, path: string, kind: 'file' | 'dir') =>
    requestJson<{ path: string; absPath: string }>('/api/fs/create', {
      method: 'POST',
      body: JSON.stringify({ workspace, path, kind }),
    }),
  renameEntry: (workspace: string, from: string, to: string) =>
    requestJson<{ from: string; to: string; absPath: string }>('/api/fs/rename', {
      method: 'POST',
      body: JSON.stringify({ workspace, from, to }),
    }),
  deleteEntry: (workspace: string, path: string, permanent = false) =>
    requestJson<{ path: string; recycled: boolean }>('/api/fs/delete', {
      method: 'POST',
      body: JSON.stringify({ workspace, path, permanent }),
    }),
  uploadFiles: (
    workspace: string,
    targetDir: string,
    files: Array<{ relPath: string; contentBase64: string }>,
  ) =>
    requestJson<{ uploaded: string[]; count: number }>('/api/fs/upload', {
      method: 'POST',
      body: JSON.stringify({ workspace, targetDir, files }),
    }),
  downloadZip: async (workspace: string, paths: string[]) => {
    const resp = await rawFetch('/api/fs/zip', {
      method: 'POST',
      body: JSON.stringify({ workspace, paths }),
    });
    if (!resp.ok) {
      const txt = await resp.text();
      throw new ApiError(txt || 'Zip 打包失败', resp.status);
    }
    const blob = await resp.blob();
    const disp = resp.headers.get('Content-Disposition') ?? '';
    const match = disp.match(/filename\*=UTF-8''([^;]+)/i);
    const filename = match ? decodeURIComponent(match[1]) : 'archive.zip';
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return filename;
  },
  openExternal: (workspace: string, path: string, appId: string, line = 1) =>
    requestJson<{ ok: true; label: string }>('/api/fs/open-external', {
      method: 'POST',
      body: JSON.stringify({ workspace, path, appId, line }),
    }),
  registerHtmlPreview: (workspace: string, path: string) =>
    requestJson<{ previewId: string; entryUrl: string }>('/api/preview/html/register', {
      method: 'POST',
      body: JSON.stringify({ workspace, path }),
    }),

  searchFiles: (workspace: string, q: string, limit = 100) =>
    requestJson<{ files: SearchFileResult[] }>(`/api/search/files${qs({ workspace, q, limit })}`),
  searchText: (params: {
    workspace: string;
    q: string;
    regex?: boolean;
    caseSensitive?: boolean;
    includeIgnored?: boolean;
    limit?: number;
  }) =>
    requestJson<SearchTextResponse>(
      `/api/search/text${qs({
        workspace: params.workspace,
        q: params.q,
        regex: params.regex ? 'true' : undefined,
        caseSensitive: params.caseSensitive ? 'true' : undefined,
        includeIgnored: params.includeIgnored ? 'true' : undefined,
        limit: params.limit,
      })}`,
    ),

  getGitRepos: (workspace: string) =>
    requestJson<{ repos: GitRepoInfo[] }>(`/api/git/repos${qs({ workspace })}`),
  getGitStatus: (workspace: string, repoRoot?: string) =>
    requestJson<GitStatusResponse>(`/api/git/status${qs({ workspace, repoRoot })}`),
  getGitDiff: (workspace: string, repoRoot: string, path: string, staged: boolean) =>
    requestJson<GitDiffFile>(
      `/api/git/diff${qs({ workspace, repoRoot, path, staged: staged ? 'true' : 'false' })}`,
    ),
  gitStage: (workspace: string, repoRoot: string, paths: string[]) =>
    requestJson<GitStatusResponse>('/api/git/stage', {
      method: 'POST',
      body: JSON.stringify({ workspace, repoRoot, paths }),
    }),
  gitUnstage: (workspace: string, repoRoot: string, paths: string[]) =>
    requestJson<GitStatusResponse>('/api/git/unstage', {
      method: 'POST',
      body: JSON.stringify({ workspace, repoRoot, paths }),
    }),
  gitDiscard: (workspace: string, repoRoot: string, paths: string[]) =>
    requestJson<{ discarded: string[]; status: GitStatusResponse }>('/api/git/discard', {
      method: 'POST',
      body: JSON.stringify({ workspace, repoRoot, paths }),
    }),
  gitCommit: (workspace: string, repoRoot: string, message: string) =>
    requestJson<{ hash: string; summary: string; status: GitStatusResponse }>('/api/git/commit', {
      method: 'POST',
      body: JSON.stringify({ workspace, repoRoot, message }),
    }),
  gitInit: (workspace: string) =>
    requestJson<GitStatusResponse>('/api/git/init', {
      method: 'POST',
      body: JSON.stringify({ workspace }),
    }),
  suggestCommitMessage: (
    workspace: string,
    repoRoot: string,
    mode: 'auto' | 'local' | 'ai' = 'auto',
  ) =>
    requestJson<{ message: string; source: 'ai' | 'local'; note?: string }>(
      '/api/git/suggest-message',
      {
        method: 'POST',
        body: JSON.stringify({ workspace, repoRoot, mode }),
      },
    ),
  getGitGraph: (params: {
    workspace: string;
    repoRoot: string;
    branch?: string;
    author?: string;
    search?: string;
    skip?: number;
    limit?: number;
  }) => requestJson<GitGraphResponse>(`/api/git/graph${qs(params)}`),
  getGitCommitDetail: (workspace: string, repoRoot: string, hash: string) =>
    requestJson<GitCommitDetail>(`/api/git/commit${qs({ workspace, repoRoot, hash })}`),
  getGitCommitFileDiff: (workspace: string, repoRoot: string, hash: string, path: string) =>
    requestJson<GitDiffFile>(
      `/api/git/commit-file${qs({ workspace, repoRoot, hash, path, mode: 'diff' })}`,
    ),
  getGitCommitFileContent: (workspace: string, repoRoot: string, hash: string, path: string) =>
    requestJson<{ content: string; hash: string; path: string }>(
      `/api/git/commit-file${qs({ workspace, repoRoot, hash, path, mode: 'content' })}`,
    ),

  getSessionAiEdits: (workspace: string, conversationId: string) =>
    requestJson<AiEditsResponse>(`/api/session/ai-edits${qs({ workspace, conversationId })}`),
};

export type LiveChannelStatus = 'ws' | 'polling' | 'connecting';

export class LiveSyncClient {
  private ws: WebSocket | null = null;
  private pollTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private closed = false;
  private wsFailures = 0;
  private workspace = '';
  private dirs: string[] = [];
  private onEvent: (ev: WsServerEvent) => void;
  private onStatus: (status: LiveChannelStatus) => void;

  constructor(
    onEvent: (ev: WsServerEvent) => void,
    onStatus: (status: LiveChannelStatus) => void,
  ) {
    this.onEvent = onEvent;
    this.onStatus = onStatus;
  }

  start(): void {
    this.closed = false;
    this.connectWs();
  }

  updateSubscription(workspace: string, dirs: string[]): void {
    this.workspace = workspace;
    this.dirs = dirs;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && workspace) {
      this.ws.send(JSON.stringify({ type: 'subscribe', workspace, dirs }));
    }
  }

  private connectWs(): void {
    if (this.closed) return;
    if (this.wsFailures >= 2) {
      this.enterPollingFallback();
      return;
    }

    this.onStatus('connecting');
    try {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = getSidecarToken();
      const wsUrl = `${proto}//${window.location.host}/ws${token ? `?token=${encodeURIComponent(token)}` : ''}`;
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        this.wsFailures = 0;
        this.stopPolling();
        this.onStatus('ws');
        if (this.workspace) {
          ws.send(JSON.stringify({ type: 'subscribe', workspace: this.workspace, dirs: this.dirs }));
        }
      };

      ws.onmessage = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.data)) as WsServerEvent;
          this.onEvent(parsed);
        } catch {
          // ignore
        }
      };

      ws.onerror = () => {
        // handled in onclose
      };

      ws.onclose = () => {
        if (this.closed) return;
        this.ws = null;
        this.wsFailures += 1;
        if (this.wsFailures >= 2) {
          this.enterPollingFallback();
        } else {
          this.reconnectTimer = window.setTimeout(() => this.connectWs(), 1500);
        }
      };
    } catch {
      this.enterPollingFallback();
    }
  }

  private enterPollingFallback(): void {
    this.onStatus('polling');
    if (this.pollTimer !== null) return;
    this.pollTimer = window.setInterval(() => {
      if (!this.workspace || document.hidden) return;
      this.onEvent({ type: 'fs:changed', workspace: this.workspace, dirs: [''], ts: Date.now() });
      this.onEvent({ type: 'git:changed', workspace: this.workspace, ts: Date.now() });
    }, 3500);
  }

  private stopPolling(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  stop(): void {
    this.closed = true;
    this.stopPolling();
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
