import { useEffect, useRef } from 'react';
import { GitWorkbenchView } from './changes/GitWorkbenchView.js';
import { LiveSyncClient } from './core/api-client.js';
import {
  getHostWorkspaces,
  initThemeObserver,
  subscribeHostWorkspaces,
} from './core/host-bridge.js';
import { workbenchRegistry } from './core/registry.js';
import { DiffTabView } from './diff/DiffViewer.js';
import { registerBuiltinFileViewers } from './editor/builtin-viewers.js';
import { FileEditorHost } from './editor/FileEditorHost.js';
import { FileExplorer } from './explorer/FileExplorer.js';
import { SearchView } from './explorer/SearchView.js';
import { PaneContainer } from './shell/PaneContainer.js';
import { SettingsView } from './shell/SettingsView.js';
import { StartPage } from './shell/StartPage.js';
import { TopBar } from './shell/TopBar.js';
import styles from './shell/shell.module.css';
import { findPaneLeaf, useWorkbenchStore } from './store/workbench-store.js';
import { ConfirmDialog } from './ui/ConfirmDialog.js';
import { QuickOpenModal } from './ui/QuickOpenModal.js';
import { ToastHost } from './ui/ToastHost.js';

let builtinsRegistered = false;
function registerBuiltinTabs() {
  if (builtinsRegistered) return;
  builtinsRegistered = true;

  workbenchRegistry.registerTab({
    id: 'builtin:start',
    kind: 'start',
    title: '开始页',
    description: '工作台快捷入口与最近文件',
    render: () => <StartPage />,
  });

  workbenchRegistry.registerTab({
    id: 'builtin:explorer',
    kind: 'explorer',
    title: '文件树',
    description: '分栏模式独立资源管理器',
    render: () => <FileExplorer />,
  });

  workbenchRegistry.registerTab({
    id: 'builtin:file',
    kind: 'file',
    title: '编辑器',
    description: 'CodeMirror 6 与全格式预览器',
    render: ({ paneId, tab }) => <FileEditorHost key={tab.id} paneId={paneId} tab={tab} />,
  });

  workbenchRegistry.registerTab({
    id: 'builtin:git',
    kind: 'git',
    title: 'Git',
    description: '源代码管理、本会话 AI 改动与只读多泳道提交图谱',
    toggleable: true,
    render: () => <GitWorkbenchView />,
  });

  workbenchRegistry.registerTab({
    id: 'builtin:diff',
    kind: 'diff',
    title: 'Diff',
    description: '工作区文件差异视图',
    render: ({ paneId, tab }) => <DiffTabView key={tab.id} paneId={paneId} tab={tab} />,
  });

  workbenchRegistry.registerTab({
    id: 'builtin:commit-diff',
    kind: 'commit-diff',
    title: '提交 Diff',
    description: '历史提交差异与版本内容',
    render: ({ paneId, tab }) => <DiffTabView key={paneId} paneId={paneId} tab={tab} />,
  });

  workbenchRegistry.registerTab({
    id: 'builtin:search',
    kind: 'search',
    title: '全局搜索',
    description: '工作区文本与正则检索',
    toggleable: true,
    render: () => <SearchView />,
  });

  workbenchRegistry.registerTab({
    id: 'builtin:settings',
    kind: 'settings',
    title: '设置',
    description: '工作台偏好与安全配置',
    render: () => <SettingsView />,
  });
}

export function App() {
  registerBuiltinTabs();
  registerBuiltinFileViewers();

  const ready = useWorkbenchStore((s) => s.ready);
  const workspace = useWorkbenchStore((s) => s.workspace);
  const settings = useWorkbenchStore((s) => s.settings);
  const rootPane = useWorkbenchStore((s) => s.rootPane);
  const expandedDirs = useWorkbenchStore((s) => s.expandedDirs);
  const mergedTreeOpen = useWorkbenchStore((s) => s.mergedTreeOpen);
  const mergedTreeWidth = useWorkbenchStore((s) => s.mergedTreeWidth);
  const setTheme = useWorkbenchStore((s) => s.setTheme);
  const setLiveStatus = useWorkbenchStore((s) => s.setLiveStatus);
  const initBootstrap = useWorkbenchStore((s) => s.initBootstrap);
  const setHostWorkspaces = useWorkbenchStore((s) => s.setHostWorkspaces);
  const setMergedTreeWidth = useWorkbenchStore((s) => s.setMergedTreeWidth);
  const bumpFsRevision = useWorkbenchStore((s) => s.bumpFsRevision);
  const bumpGitRevision = useWorkbenchStore((s) => s.bumpGitRevision);

  const liveRef = useRef<LiveSyncClient | null>(null);

  // 1. Theme synchronization + host workspace binding
  useEffect(() => {
    const stopTheme = initThemeObserver((t) => setTheme(t));

    let unsubWs = () => {};
    void (async () => {
      const hostWs = await getHostWorkspaces();
      await initBootstrap(hostWs);
      unsubWs = subscribeHostWorkspaces((nextPaths) => {
        void setHostWorkspaces(nextPaths);
      });
    })();

    return () => {
      stopTheme();
      unsubWs();
    };
  }, [initBootstrap, setHostWorkspaces, setTheme]);

  // 2. Live WebSocket sync with automatic ETag polling fallback
  useEffect(() => {
    const client = new LiveSyncClient(
      (ev) => {
        if (ev.type === 'fs:changed') bumpFsRevision();
        else if (ev.type === 'git:changed') bumpGitRevision();
      },
      (status) => setLiveStatus(status),
    );
    liveRef.current = client;
    client.start();
    return () => {
      client.stop();
      liveRef.current = null;
    };
  }, [bumpFsRevision, bumpGitRevision, setLiveStatus]);

  useEffect(() => {
    liveRef.current?.updateSubscription(workspace, expandedDirs);
  }, [workspace, expandedDirs]);

  // 3. Conflict-free workbench keyboard shortcuts (yields Ctrl+Shift+B/Ctrl+P/Ctrl+W/Ctrl+Tab/Ctrl+D to Antigravity)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      // Alt+P -> Quick Open file inside workbench
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && key === 'p') {
        e.preventDefault();
        useWorkbenchStore.getState().setQuickOpenVisible(true);
        return;
      }
      // Ctrl+Shift+F -> Global text search
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && key === 'f') {
        e.preventDefault();
        useWorkbenchStore.getState().openSingletonTab('search', '全局搜索');
        return;
      }
      // Alt+W -> Close active internal workbench tab
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && key === 'w') {
        e.preventDefault();
        const st = useWorkbenchStore.getState();
        const leaf = findPaneLeaf(st.rootPane, st.activePaneId);
        if (leaf?.activeTabId) {
          st.closeTab(leaf.id, leaf.activeTabId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const showMergedDrawer = (settings?.fileTreeMode ?? 'merged') === 'merged' && mergedTreeOpen;

  const startDrawerResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = mergedTreeWidth;
    const onMove = (ev: MouseEvent) => {
      setMergedTreeWidth(startW + (ev.clientX - startX));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  return (
    <div className={styles.shellRoot}>
      <TopBar />

      <main className={styles.mainBody}>
        {showMergedDrawer && (
          <>
            <aside className={styles.mergedDrawer} style={{ width: mergedTreeWidth }}>
              <FileExplorer />
            </aside>
            <div
              className={styles.drawerSplitter}
              onMouseDown={startDrawerResize}
              title="拖动调整文件树抽屉宽度"
            />
          </>
        )}

        <section className={styles.workspaceCanvas}>
          {ready ? (
            <PaneContainer node={rootPane} />
          ) : (
            <div style={{ padding: 20, color: 'var(--bsb-fg-muted)' }}>正在初始化 Better Sidebar…</div>
          )}
        </section>
      </main>

      <QuickOpenModal />
      <ConfirmDialog />
      <ToastHost />
    </div>
  );
}
