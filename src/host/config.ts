import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type {
  BetterSidebarSettings,
  BetterSidebarSettingsPatch,
  OpenWithApp,
  WorkspaceState,
} from '../shared/types.js';
import { DEFAULT_EXCLUDE_GLOBS } from '../shared/path-utils.js';

interface StoredSettings extends Omit<BetterSidebarSettings, 'commitAi'> {
  commitAi: {
    enabled: boolean;
    baseUrl: string;
    model: string;
    apiKey: string;
  };
}

export function resolvePluginDataDir(overrideDir?: string): string {
  if (overrideDir) return resolve(overrideDir);
  const envDir =
    process.env.PLUGIN_DATA ||
    process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR ||
    join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'better-sidebar');
  return resolve(envDir);
}

export function resolveAntigravityBrainDir(): string {
  const appData = process.env.ANTIGRAVITY_SIDECAR_APP_DATA_DIR;
  if (appData) return join(appData, 'brain');
  const execData = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
  if (execData) {
    const idx = execData.toLowerCase().indexOf('sidecar_data');
    if (idx > 0) {
      return join(execData.slice(0, idx), 'brain');
    }
  }
  return join(homedir(), '.gemini', 'antigravity', 'brain');
}

export function atomicWriteFileSync(filePath: string, content: string | Buffer): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${randomBytes(4).toString('hex')}`;
  writeFileSync(tmpPath, content);
  try {
    renameSync(tmpPath, filePath);
  } catch (err) {
    // Windows fallback when destination is briefly locked
    try {
      writeFileSync(filePath, content);
      unlinkSync(tmpPath);
    } catch {
      try {
        unlinkSync(tmpPath);
      } catch {
        // ignore cleanup error
      }
      throw err;
    }
  }
}

export function createDefaultSettings(detectedApps: OpenWithApp[] = []): StoredSettings {
  return {
    fileTreeMode: 'merged',
    showHiddenAndIgnored: false,
    excludeGlobs: [...DEFAULT_EXCLUDE_GLOBS],
    largeFileThresholdBytes: 1024 * 1024, // 1 MiB
    allowOutsideWorkspace: false,
    allowedExtraDirs: [],
    htmlSandbox: {
      allowScripts: true,
      allowForms: false,
      allowPopups: false,
    },
    markdown: {
      defaultMode: 'split',
      editorFontSize: 13,
      previewFontSize: 14,
    },
    openWithApps: detectedApps,
    enabledTabs: {
      start: true,
      files: true,
      git: true,
      search: true,
      settings: true,
    },
    startPageCards: ['files', 'git', 'search', 'recent', 'settings'],
    commitAi: {
      enabled: false,
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: '',
    },
  };
}

function maskApiKey(apiKey: string): { hasApiKey: boolean; apiKeyHint: string } {
  const trimmed = apiKey.trim();
  if (!trimmed) return { hasApiKey: false, apiKeyHint: '' };
  if (trimmed.length <= 6) return { hasApiKey: true, apiKeyHint: '***' };
  return {
    hasApiKey: true,
    apiKeyHint: `${trimmed.slice(0, 3)}…${trimmed.slice(-4)}`,
  };
}

export class ConfigStore {
  readonly dataDir: string;
  readonly settingsPath: string;
  readonly workspacesDir: string;
  readonly recentWorkspacesPath: string;
  readonly aiEditsDir: string;
  private detectedApps: OpenWithApp[];

  constructor(dataDir?: string, detectedApps: OpenWithApp[] = []) {
    this.dataDir = resolvePluginDataDir(dataDir);
    this.settingsPath = join(this.dataDir, 'settings.json');
    this.workspacesDir = join(this.dataDir, 'workspaces');
    this.recentWorkspacesPath = join(this.dataDir, 'recent-workspaces.json');
    this.aiEditsDir = join(this.dataDir, 'ai-edits');
    this.detectedApps = detectedApps;
    mkdirSync(this.dataDir, { recursive: true });
    mkdirSync(this.workspacesDir, { recursive: true });
    mkdirSync(this.aiEditsDir, { recursive: true });
  }

  getStoredSettings(): StoredSettings {
    const defaults = createDefaultSettings(this.detectedApps);
    if (!existsSync(this.settingsPath)) {
      return defaults;
    }
    try {
      const raw = JSON.parse(readFileSync(this.settingsPath, 'utf-8')) as Partial<StoredSettings>;
      return {
        ...defaults,
        ...raw,
        htmlSandbox: { ...defaults.htmlSandbox, ...(raw.htmlSandbox ?? {}) },
        markdown: { ...defaults.markdown, ...(raw.markdown ?? {}) },
        enabledTabs: { ...defaults.enabledTabs, ...(raw.enabledTabs ?? {}) },
        commitAi: { ...defaults.commitAi, ...(raw.commitAi ?? {}) },
        openWithApps:
          Array.isArray(raw.openWithApps) && raw.openWithApps.length > 0
            ? raw.openWithApps
            : defaults.openWithApps,
        excludeGlobs: Array.isArray(raw.excludeGlobs) ? raw.excludeGlobs : defaults.excludeGlobs,
        allowedExtraDirs: Array.isArray(raw.allowedExtraDirs)
          ? raw.allowedExtraDirs
          : defaults.allowedExtraDirs,
        startPageCards:
          Array.isArray(raw.startPageCards) && raw.startPageCards.length > 0
            ? raw.startPageCards
            : defaults.startPageCards,
      };
    } catch {
      return defaults;
    }
  }

  getPublicSettings(): BetterSidebarSettings {
    const stored = this.getStoredSettings();
    const { apiKey, ...restCommitAi } = stored.commitAi;
    return {
      ...stored,
      commitAi: {
        ...restCommitAi,
        ...maskApiKey(apiKey),
      },
    };
  }

  updateSettings(patch: BetterSidebarSettingsPatch): BetterSidebarSettings {
    const current = this.getStoredSettings();
    const next: StoredSettings = {
      ...current,
      ...patch,
      htmlSandbox: { ...current.htmlSandbox, ...(patch.htmlSandbox ?? {}) },
      markdown: { ...current.markdown, ...(patch.markdown ?? {}) },
      enabledTabs: { ...current.enabledTabs, ...(patch.enabledTabs ?? {}) },
      commitAi: {
        ...current.commitAi,
        ...(patch.commitAi?.enabled !== undefined ? { enabled: patch.commitAi.enabled } : {}),
        ...(patch.commitAi?.baseUrl !== undefined ? { baseUrl: patch.commitAi.baseUrl.trim() } : {}),
        ...(patch.commitAi?.model !== undefined ? { model: patch.commitAi.model.trim() } : {}),
        ...(patch.commitAi?.apiKey !== undefined ? { apiKey: patch.commitAi.apiKey.trim() } : {}),
      },
    };
    atomicWriteFileSync(this.settingsPath, JSON.stringify(next, null, 2));
    return this.getPublicSettings();
  }

  private workspaceKey(workspace: string): string {
    const normalized = resolve(workspace).toLowerCase();
    return createHash('sha256').update(normalized).digest('hex').slice(0, 16);
  }

  getWorkspaceState(workspace: string): WorkspaceState | null {
    if (!workspace) return null;
    const filePath = join(this.workspacesDir, `${this.workspaceKey(workspace)}.json`);
    if (!existsSync(filePath)) return null;
    try {
      return JSON.parse(readFileSync(filePath, 'utf-8')) as WorkspaceState;
    } catch {
      return null;
    }
  }

  saveWorkspaceState(state: WorkspaceState): WorkspaceState {
    const next: WorkspaceState = { ...state, updatedAt: Date.now() };
    const filePath = join(this.workspacesDir, `${this.workspaceKey(state.workspace)}.json`);
    atomicWriteFileSync(filePath, JSON.stringify(next, null, 2));
    this.recordRecentWorkspace(state.workspace);
    return next;
  }

  getRecentWorkspaces(): string[] {
    if (!existsSync(this.recentWorkspacesPath)) return [];
    try {
      const list = JSON.parse(readFileSync(this.recentWorkspacesPath, 'utf-8'));
      return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  }

  recordRecentWorkspace(workspace: string): string[] {
    const clean = resolve(workspace);
    const prev = this.getRecentWorkspaces().filter(
      (item) => item.toLowerCase() !== clean.toLowerCase(),
    );
    const next = [clean, ...prev].slice(0, 20);
    atomicWriteFileSync(this.recentWorkspacesPath, JSON.stringify(next, null, 2));
    return next;
  }
}
