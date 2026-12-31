import { existsSync, watch, type FSWatcher } from 'node:fs';
import { join, resolve } from 'node:path';
import { toPosixPath } from '../../shared/path-utils.js';

export interface WatchCallbacks {
  onFsChanged: (workspace: string, dirs: string[]) => void;
  onGitChanged: (workspace: string) => void;
}

/**
 * Pure filter for .git directory watch events.
 * Explicitly ignores transient *.lock files (e.g. index.lock created by `git status` on Windows)
 * to prevent self-triggered refresh storms.
 */
export function shouldNotifyGitFile(filename: string | Buffer | null | undefined): boolean {
  const name = filename ? String(filename) : '';
  if (!name) return true;
  if (name.endsWith('.lock') || name.includes('.tmp.')) return false;
  return /^(index|HEAD|MERGE_HEAD|COMMIT_EDITMSG|packed-refs|refs)$/i.test(name);
}

/**
 * Pure filter for expanded workspace directory watch events.
 * Ignores atomic write temp files and editor swap/lock noise.
 */
export function shouldNotifyWorkspaceFile(filename: string | Buffer | null | undefined): boolean {
  const name = filename ? String(filename) : '';
  if (!name) return true;
  if (name.endsWith('.lock') || name.endsWith('.swp') || name.startsWith('~$')) return false;
  if (/\.tmp\.[0-9]+\.[0-9a-f]+$/i.test(name)) return false;
  return true;
}

interface WorkspaceWatchEntry {
  workspace: string;
  dirWatchers: Map<string, FSWatcher>;
  gitWatcher: FSWatcher | null;
  pendingDirs: Set<string>;
  fsTimer: NodeJS.Timeout | null;
  gitTimer: NodeJS.Timeout | null;
}

export class WorkspaceWatcher {
  private entries = new Map<string, WorkspaceWatchEntry>();
  private callbacks: WatchCallbacks;

  constructor(callbacks: WatchCallbacks) {
    this.callbacks = callbacks;
  }

  syncWatch(workspaceRoot: string, expandedDirs: readonly string[]): void {
    const wsKey = resolve(workspaceRoot);
    if (!existsSync(wsKey)) return;

    let entry = this.entries.get(wsKey);
    if (!entry) {
      entry = {
        workspace: wsKey,
        dirWatchers: new Map(),
        gitWatcher: null,
        pendingDirs: new Set(),
        fsTimer: null,
        gitTimer: null,
      };
      this.entries.set(wsKey, entry);
      this.setupGitWatch(entry);
    }

    const desired = new Set<string>(['']);
    for (const dir of expandedDirs) {
      desired.add(toPosixPath(dir));
    }

    // Remove watchers no longer expanded
    for (const [dirRel, watcher] of entry.dirWatchers.entries()) {
      if (!desired.has(dirRel)) {
        try {
          watcher.close();
        } catch {
          // ignore
        }
        entry.dirWatchers.delete(dirRel);
      }
    }

    // Add watchers for newly expanded dirs (capped at 64 to keep OS handles tiny)
    for (const dirRel of desired) {
      if (entry.dirWatchers.size >= 64) break;
      if (entry.dirWatchers.has(dirRel)) continue;
      const absDir = dirRel ? join(wsKey, dirRel) : wsKey;
      if (!existsSync(absDir)) continue;
      try {
        const w = watch(absDir, { persistent: false }, (_eventType, filename) => {
          if (shouldNotifyWorkspaceFile(filename)) {
            this.scheduleFsFlush(entry!, dirRel);
          }
        });
        w.on('error', () => {
          try {
            w.close();
          } catch {
            // ignore
          }
          entry!.dirWatchers.delete(dirRel);
        });
        entry.dirWatchers.set(dirRel, w);
      } catch {
        // ignore unwatched dir
      }
    }
  }

  private setupGitWatch(entry: WorkspaceWatchEntry): void {
    const gitDir = join(entry.workspace, '.git');
    if (!existsSync(gitDir)) return;
    try {
      const w = watch(gitDir, { persistent: false }, (_eventType, filename) => {
        if (shouldNotifyGitFile(filename)) {
          this.scheduleGitFlush(entry);
        }
      });
      w.on('error', () => {
        try {
          w.close();
        } catch {
          // ignore
        }
        entry.gitWatcher = null;
      });
      entry.gitWatcher = w;
    } catch {
      // ignore
    }
  }

  private scheduleFsFlush(entry: WorkspaceWatchEntry, dirRel: string): void {
    entry.pendingDirs.add(dirRel);
    if (entry.fsTimer) return;
    entry.fsTimer = setTimeout(() => {
      entry.fsTimer = null;
      const dirs = [...entry.pendingDirs];
      entry.pendingDirs.clear();
      if (dirs.length > 0) {
        this.callbacks.onFsChanged(entry.workspace, dirs);
        this.scheduleGitFlush(entry);
      }
    }, 250);
  }

  private scheduleGitFlush(entry: WorkspaceWatchEntry): void {
    if (entry.gitTimer) return;
    entry.gitTimer = setTimeout(() => {
      entry.gitTimer = null;
      this.callbacks.onGitChanged(entry.workspace);
    }, 400);
  }

  closeAll(): void {
    for (const entry of this.entries.values()) {
      if (entry.fsTimer) clearTimeout(entry.fsTimer);
      if (entry.gitTimer) clearTimeout(entry.gitTimer);
      for (const w of entry.dirWatchers.values()) {
        try {
          w.close();
        } catch {
          // ignore
        }
      }
      if (entry.gitWatcher) {
        try {
          entry.gitWatcher.close();
        } catch {
          // ignore
        }
      }
    }
    this.entries.clear();
  }
}
