import { create } from 'zustand';
import type {
  BetterSidebarSettings,
  BetterSidebarSettingsPatch,
  OpenWithApp,
  PaneLeaf,
  PaneNode,
  TabItem,
  WorkspaceState,
} from '../../shared/types.js';
import { getBaseName } from '../../shared/path-utils.js';
import { apiClient, type LiveChannelStatus } from '../core/api-client.js';
import { setHostTabTitle } from '../core/host-bridge.js';

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'info' | 'success' | 'warning' | 'error';
}

export interface ConfirmDialogRequest {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
}

export type DropZone = 'center' | 'left' | 'right' | 'top' | 'bottom';

let paneCounter = 1;
function nextPaneId(): string {
  return `pane-${Date.now().toString(36)}-${paneCounter++}`;
}

export function createDefaultStartTab(): TabItem {
  return {
    id: 'tab-start',
    kind: 'start',
    title: '开始页',
  };
}

export function createInitialRootPane(): PaneLeaf {
  const start = createDefaultStartTab();
  return {
    type: 'leaf',
    id: 'pane-main',
    tabs: [start],
    activeTabId: start.id,
  };
}

export function findPaneLeaf(node: PaneNode, paneId: string): PaneLeaf | null {
  if (node.type === 'leaf') return node.id === paneId ? node : null;
  return findPaneLeaf(node.first, paneId) ?? findPaneLeaf(node.second, paneId);
}

export function firstPaneLeaf(node: PaneNode): PaneLeaf {
  return node.type === 'leaf' ? node : firstPaneLeaf(node.first);
}

export function mapPaneTree(node: PaneNode, fn: (leaf: PaneLeaf) => PaneNode): PaneNode {
  if (node.type === 'leaf') return fn(node);
  return {
    ...node,
    first: mapPaneTree(node.first, fn),
    second: mapPaneTree(node.second, fn),
  };
}

export function pruneEmptyPanes(node: PaneNode): PaneNode | null {
  if (node.type === 'leaf') {
    return node.tabs.length > 0 ? node : null;
  }
  const first = pruneEmptyPanes(node.first);
  const second = pruneEmptyPanes(node.second);
  if (!first && !second) return null;
  if (!first) return second;
  if (!second) return first;
  return { ...node, first, second };
}

export function updateSplitRatio(node: PaneNode, splitId: string, ratio: number): PaneNode {
  const clamped = Math.max(0.18, Math.min(0.82, ratio));
  if (node.type === 'leaf') return node;
  if (node.id === splitId) {
    return { ...node, ratio: clamped };
  }
  return {
    ...node,
    first: updateSplitRatio(node.first, splitId, clamped),
    second: updateSplitRatio(node.second, splitId, clamped),
  };
}

function updateHostTitleFromState(rootPane: PaneNode, activePaneId: string): void {
  const leaf = findPaneLeaf(rootPane, activePaneId) ?? firstPaneLeaf(rootPane);
  const activeTab = leaf.tabs.find((t) => t.id === leaf.activeTabId);
  if (!activeTab || activeTab.kind === 'start') {
    setHostTabTitle('Better Sidebar');
    return;
  }
  if (activeTab.kind === 'git') {
    setHostTabTitle('Better Sidebar · Git');
    return;
  }
  if (activeTab.kind === 'search') {
    setHostTabTitle('Better Sidebar · 搜索');
    return;
  }
  if (activeTab.kind === 'settings') {
    setHostTabTitle('Better Sidebar · 设置');
    return;
  }
  setHostTabTitle(`Better Sidebar · ${activeTab.title}`);
}

let saveTimer: number | null = null;

interface WorkbenchStoreState {
  ready: boolean;
  theme: 'dark' | 'light';
  liveStatus: LiveChannelStatus;
  workspace: string;
  hostWorkspaces: string[];
  recentWorkspaces: string[];
  detectedApps: OpenWithApp[];
  settings: BetterSidebarSettings | null;
  rootPane: PaneNode;
  activePaneId: string;
  expandedDirs: string[];
  recentFiles: string[];
  mergedTreeOpen: boolean;
  mergedTreeWidth: number;
  fsRevision: number;
  gitRevision: number;
  quickOpenVisible: boolean;
  toasts: ToastMessage[];
  confirmDialog: ConfirmDialogRequest | null;

  setTheme: (theme: 'dark' | 'light') => void;
  setLiveStatus: (status: LiveChannelStatus) => void;
  initBootstrap: (hostWorkspaces: string[]) => Promise<void>;
  setHostWorkspaces: (hostWorkspaces: string[]) => Promise<void>;
  switchWorkspace: (workspace: string) => Promise<void>;
  updateSettings: (patch: BetterSidebarSettingsPatch) => Promise<void>;

  openTab: (tab: TabItem, targetPaneId?: string) => void;
  openFile: (relPath: string, options?: { line?: number; paneId?: string }) => void;
  openSingletonTab: (kind: 'start' | 'explorer' | 'git' | 'search' | 'settings', title: string) => void;
  closeTab: (paneId: string, tabId: string, force?: boolean) => void;
  setActiveTab: (paneId: string, tabId: string) => void;
  setActivePane: (paneId: string) => void;
  markTabDirty: (tabId: string, dirty: boolean) => void;
  moveTab: (fromPaneId: string, tabId: string, toPaneId: string, zone: DropZone) => void;
  resizeSplit: (splitId: string, ratio: number) => void;

  toggleExpandedDir: (dirRelPath: string) => void;
  setMergedTreeOpen: (open: boolean) => void;
  setMergedTreeWidth: (width: number) => void;
  bumpFsRevision: () => void;
  bumpGitRevision: () => void;
  setQuickOpenVisible: (visible: boolean) => void;

  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  dismissToast: (id: string) => void;
  requestConfirm: (req: ConfirmDialogRequest) => void;
  closeConfirm: () => void;
  scheduleSaveState: () => void;
}

export const useWorkbenchStore = create<WorkbenchStoreState>((set, get) => ({
  ready: false,
  theme: 'dark',
  liveStatus: 'connecting',
  workspace: '',
  hostWorkspaces: [],
  recentWorkspaces: [],
  detectedApps: [],
  settings: null,
  rootPane: createInitialRootPane(),
  activePaneId: 'pane-main',
  expandedDirs: [],
  recentFiles: [],
  mergedTreeOpen: true,
  mergedTreeWidth: 220,
  fsRevision: 0,
  gitRevision: 0,
  quickOpenVisible: false,
  toasts: [],
  confirmDialog: null,

  setTheme: (theme) => set({ theme }),
  setLiveStatus: (liveStatus) => set({ liveStatus }),

  initBootstrap: async (hostWorkspaces) => {
    try {
      const [health, settings] = await Promise.all([
        apiClient.health(),
        apiClient.getSettings(),
      ]);
      const initialWs =
        hostWorkspaces[0] ||
        health.recentWorkspaces[0] ||
        '';
      set({
        detectedApps: health.detectedApps,
        recentWorkspaces: health.recentWorkspaces,
        hostWorkspaces,
        settings,
        ready: true,
      });
      if (initialWs) {
        await get().switchWorkspace(initialWs);
      }
    } catch (err: unknown) {
      set({ ready: true });
      get().pushToast(
        `初始化工作台失败：${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    }
  },

  setHostWorkspaces: async (hostWorkspaces) => {
    const prev = get().workspace;
    set({ hostWorkspaces });
    if (hostWorkspaces.length > 0 && (!prev || !hostWorkspaces.some((w) => w.toLowerCase() === prev.toLowerCase()))) {
      await get().switchWorkspace(hostWorkspaces[0]);
    }
  },

  switchWorkspace: async (workspace) => {
    const clean = workspace.trim();
    if (!clean) return;
    try {
      const res = await apiClient.getState(clean);
      const saved = res.state;
      if (saved && saved.rootPane) {
        const activeLeaf = findPaneLeaf(saved.rootPane, saved.activePaneId) ?? firstPaneLeaf(saved.rootPane);
        set({
          workspace: clean,
          recentWorkspaces: res.recentWorkspaces.includes(clean)
            ? res.recentWorkspaces
            : [clean, ...res.recentWorkspaces],
          rootPane: saved.rootPane,
          activePaneId: activeLeaf.id,
          expandedDirs: saved.expandedDirs ?? [],
          recentFiles: saved.recentFiles ?? [],
          mergedTreeOpen: saved.mergedTreeOpen ?? true,
          mergedTreeWidth: saved.mergedTreeWidth ?? 220,
        });
        updateHostTitleFromState(saved.rootPane, activeLeaf.id);
      } else {
        const initialPane = createInitialRootPane();
        set({
          workspace: clean,
          recentWorkspaces: res.recentWorkspaces.includes(clean)
            ? res.recentWorkspaces
            : [clean, ...res.recentWorkspaces],
          rootPane: initialPane,
          activePaneId: initialPane.id,
          expandedDirs: [],
          recentFiles: [],
          mergedTreeOpen: true,
          mergedTreeWidth: 220,
        });
        updateHostTitleFromState(initialPane, initialPane.id);
        get().scheduleSaveState();
      }
      get().bumpFsRevision();
      get().bumpGitRevision();
    } catch (err: unknown) {
      get().pushToast(
        `切换工作区失败：${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    }
  },

  updateSettings: async (patch) => {
    try {
      const updated = await apiClient.updateSettings(patch);
      set({ settings: updated });
      get().bumpFsRevision();
    } catch (err: unknown) {
      get().pushToast(
        `保存设置失败：${err instanceof Error ? err.message : String(err)}`,
        'error',
      );
    }
  },

  openTab: (tab, targetPaneId) => {
    const state = get();
    const paneId = targetPaneId ?? state.activePaneId;
    const leaf = findPaneLeaf(state.rootPane, paneId) ?? firstPaneLeaf(state.rootPane);

    // Check if matching tab already exists in target leaf
    const existing = leaf.tabs.find((t) => t.id === tab.id);
    const nextRoot = mapPaneTree(state.rootPane, (l) => {
      if (l.id !== leaf.id) return l;
      if (existing) {
        return {
          ...l,
          tabs: l.tabs.map((t) => (t.id === tab.id ? { ...t, ...tab, dirty: t.dirty } : t)),
          activeTabId: tab.id,
        };
      }
      return {
        ...l,
        tabs: [...l.tabs, tab],
        activeTabId: tab.id,
      };
    });

    set({ rootPane: nextRoot, activePaneId: leaf.id });
    updateHostTitleFromState(nextRoot, leaf.id);
    get().scheduleSaveState();
  },

  openFile: (relPath, options) => {
    const name = getBaseName(relPath) || relPath;
    const tab: TabItem = {
      id: `file:${relPath}`,
      kind: 'file',
      title: name,
      path: relPath,
      line: options?.line,
    };
    const prevRecent = get().recentFiles.filter((p) => p !== relPath);
    set({ recentFiles: [relPath, ...prevRecent].slice(0, 20) });
    get().openTab(tab, options?.paneId);
  },

  openSingletonTab: (kind, title) => {
    get().openTab({ id: `tab-${kind}`, kind, title });
  },

  closeTab: (paneId, tabId, force = false) => {
    const state = get();
    const leaf = findPaneLeaf(state.rootPane, paneId);
    if (!leaf) return;
    const target = leaf.tabs.find((t) => t.id === tabId);
    if (!target) return;

    if (target.dirty && !force) {
      get().requestConfirm({
        title: '存在未保存修改',
        message: `文件「${target.title}」尚未保存，确定放弃修改并关闭标签页吗？`,
        confirmLabel: '放弃并关闭',
        danger: true,
        onConfirm: () => get().closeTab(paneId, tabId, true),
      });
      return;
    }

    const updatedRoot = mapPaneTree(state.rootPane, (l) => {
      if (l.id !== paneId) return l;
      const idx = l.tabs.findIndex((t) => t.id === tabId);
      const nextTabs = l.tabs.filter((t) => t.id !== tabId);
      let nextActive = l.activeTabId;
      if (l.activeTabId === tabId) {
        nextActive = nextTabs[Math.min(idx, nextTabs.length - 1)]?.id ?? null;
      }
      return { ...l, tabs: nextTabs, activeTabId: nextActive };
    });

    const pruned = pruneEmptyPanes(updatedRoot) ?? createInitialRootPane();
    const nextActiveLeaf = findPaneLeaf(pruned, state.activePaneId) ?? firstPaneLeaf(pruned);
    set({ rootPane: pruned, activePaneId: nextActiveLeaf.id });
    updateHostTitleFromState(pruned, nextActiveLeaf.id);
    get().scheduleSaveState();
  },

  setActiveTab: (paneId, tabId) => {
    const nextRoot = mapPaneTree(get().rootPane, (l) =>
      l.id === paneId ? { ...l, activeTabId: tabId } : l,
    );
    set({ rootPane: nextRoot, activePaneId: paneId });
    updateHostTitleFromState(nextRoot, paneId);
    get().scheduleSaveState();
  },

  setActivePane: (paneId) => {
    set({ activePaneId: paneId });
    updateHostTitleFromState(get().rootPane, paneId);
  },

  markTabDirty: (tabId, dirty) => {
    const nextRoot = mapPaneTree(get().rootPane, (l) => ({
      ...l,
      tabs: l.tabs.map((t) => (t.id === tabId ? { ...t, dirty } : t)),
    }));
    set({ rootPane: nextRoot });
  },

  moveTab: (fromPaneId, tabId, toPaneId, zone) => {
    const state = get();
    const srcLeaf = findPaneLeaf(state.rootPane, fromPaneId);
    if (!srcLeaf) return;
    const movingTab = srcLeaf.tabs.find((t) => t.id === tabId);
    if (!movingTab) return;

    // Dropping on center of same pane does nothing
    if (fromPaneId === toPaneId && zone === 'center') return;
    // Splitting the only tab in the same pane does nothing
    if (fromPaneId === toPaneId && srcLeaf.tabs.length <= 1) return;

    // Remove tab from source pane
    let nextRoot = mapPaneTree(state.rootPane, (l) => {
      if (l.id !== fromPaneId) return l;
      const idx = l.tabs.findIndex((t) => t.id === tabId);
      const remaining = l.tabs.filter((t) => t.id !== tabId);
      const nextActive =
        l.activeTabId === tabId
          ? remaining[Math.min(idx, remaining.length - 1)]?.id ?? null
          : l.activeTabId;
      return { ...l, tabs: remaining, activeTabId: nextActive };
    });

    let targetFocusPaneId = toPaneId;

    if (zone === 'center') {
      nextRoot = mapPaneTree(nextRoot, (l) => {
        if (l.id !== toPaneId) return l;
        const deduped = l.tabs.filter((t) => t.id !== movingTab.id);
        return {
          ...l,
          tabs: [...deduped, movingTab],
          activeTabId: movingTab.id,
        };
      });
    } else {
      const newLeafId = nextPaneId();
      targetFocusPaneId = newLeafId;
      const newLeaf: PaneLeaf = {
        type: 'leaf',
        id: newLeafId,
        tabs: [movingTab],
        activeTabId: movingTab.id,
      };
      const direction: 'horizontal' | 'vertical' =
        zone === 'left' || zone === 'right' ? 'horizontal' : 'vertical';
      const newFirst = zone === 'left' || zone === 'top';
      nextRoot = mapPaneTree(nextRoot, (l) => {
        if (l.id !== toPaneId) return l;
        return {
          type: 'split',
          id: `split-${Date.now().toString(36)}-${paneCounter++}`,
          direction,
          ratio: 0.5,
          first: newFirst ? newLeaf : l,
          second: newFirst ? l : newLeaf,
        };
      });
    }

    const pruned = pruneEmptyPanes(nextRoot) ?? createInitialRootPane();
    const focusLeaf = findPaneLeaf(pruned, targetFocusPaneId) ?? firstPaneLeaf(pruned);
    set({ rootPane: pruned, activePaneId: focusLeaf.id });
    updateHostTitleFromState(pruned, focusLeaf.id);
    get().scheduleSaveState();
  },

  resizeSplit: (splitId, ratio) => {
    set({ rootPane: updateSplitRatio(get().rootPane, splitId, ratio) });
    get().scheduleSaveState();
  },

  toggleExpandedDir: (dirRelPath) => {
    const prev = get().expandedDirs;
    const exists = prev.includes(dirRelPath);
    const next = exists ? prev.filter((d) => d !== dirRelPath) : [...prev, dirRelPath];
    set({ expandedDirs: next });
    get().scheduleSaveState();
  },

  setMergedTreeOpen: (mergedTreeOpen) => {
    set({ mergedTreeOpen });
    get().scheduleSaveState();
  },

  setMergedTreeWidth: (mergedTreeWidth) => {
    set({ mergedTreeWidth: Math.max(160, Math.min(460, mergedTreeWidth)) });
    get().scheduleSaveState();
  },

  bumpFsRevision: () => set((s) => ({ fsRevision: s.fsRevision + 1 })),
  bumpGitRevision: () => set((s) => ({ gitRevision: s.gitRevision + 1 })),
  setQuickOpenVisible: (quickOpenVisible) => set({ quickOpenVisible }),

  pushToast: (text, tone = 'info') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, text, tone }] }));
    window.setTimeout(() => get().dismissToast(id), 3600);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  requestConfirm: (confirmDialog) => set({ confirmDialog }),
  closeConfirm: () => set({ confirmDialog: null }),

  scheduleSaveState: () => {
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      const s = get();
      if (!s.workspace) return;
      const payload: WorkspaceState = {
        workspace: s.workspace,
        updatedAt: Date.now(),
        rootPane: s.rootPane,
        activePaneId: s.activePaneId,
        expandedDirs: s.expandedDirs,
        recentFiles: s.recentFiles,
        mergedTreeOpen: s.mergedTreeOpen,
        mergedTreeWidth: s.mergedTreeWidth,
      };
      void apiClient.saveState(payload).catch(() => {
        // silent persistence retry on next change
      });
    }, 350);
  },
}));
