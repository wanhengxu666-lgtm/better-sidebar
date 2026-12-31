import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  FolderKanban,
  FolderTree,
  GitBranch,
  Home,
  PanelLeft,
  RefreshCw,
  Search,
  Settings,
} from 'lucide-react';
import { getBaseName } from '../../shared/path-utils.js';
import { apiClient } from '../core/api-client.js';
import { useWorkbenchStore } from '../store/workbench-store.js';
import styles from './shell.module.css';

export function TopBar() {
  const workspace = useWorkbenchStore((s) => s.workspace);
  const hostWorkspaces = useWorkbenchStore((s) => s.hostWorkspaces);
  const recentWorkspaces = useWorkbenchStore((s) => s.recentWorkspaces);
  const settings = useWorkbenchStore((s) => s.settings);
  const liveStatus = useWorkbenchStore((s) => s.liveStatus);
  const mergedTreeOpen = useWorkbenchStore((s) => s.mergedTreeOpen);
  const setMergedTreeOpen = useWorkbenchStore((s) => s.setMergedTreeOpen);
  const switchWorkspace = useWorkbenchStore((s) => s.switchWorkspace);
  const openSingletonTab = useWorkbenchStore((s) => s.openSingletonTab);
  const setQuickOpenVisible = useWorkbenchStore((s) => s.setQuickOpenVisible);
  const bumpFsRevision = useWorkbenchStore((s) => s.bumpFsRevision);
  const bumpGitRevision = useWorkbenchStore((s) => s.bumpGitRevision);
  const pushToast = useWorkbenchStore((s) => s.pushToast);

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [customPath, setCustomPath] = useState('');
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, []);

  const fileTreeMode = settings?.fileTreeMode ?? 'merged';
  const enabledTabs = settings?.enabledTabs ?? {};

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPath.trim()) return;
    try {
      const res = await apiClient.validateWorkspace(customPath.trim());
      await switchWorkspace(res.workspace);
      setCustomPath('');
      setDropdownOpen(false);
      pushToast(`已切换工作区：${getBaseName(res.workspace)}`, 'success');
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : '无效目录', 'error');
    }
  };

  const liveClass =
    liveStatus === 'ws'
      ? styles.liveWs
      : liveStatus === 'polling'
        ? styles.livePolling
        : styles.liveConnecting;
  const liveTitle =
    liveStatus === 'ws'
      ? '实时同步：WebSocket 已连接'
      : liveStatus === 'polling'
        ? '实时同步：已自动降级为轻量轮询'
        : '实时同步：连接中…';

  return (
    <header className={styles.topBar}>
      <div className={styles.topLeft}>
        {fileTreeMode === 'merged' ? (
          <button
            className={`bsb-icon-btn ${mergedTreeOpen ? 'active' : ''}`}
            title="显隐合并文件树抽屉"
            onClick={() => setMergedTreeOpen(!mergedTreeOpen)}
          >
            <PanelLeft size={15} />
          </button>
        ) : (
          <button
            className="bsb-icon-btn"
            title="打开独立文件树页签（分栏模式）"
            onClick={() => openSingletonTab('explorer', '文件树')}
          >
            <FolderTree size={15} />
          </button>
        )}

        <div className={styles.wsDropdownWrap} ref={wrapRef}>
          <button
            className={styles.wsPickerBtn}
            aria-label="切换工作区"
            onClick={() => setDropdownOpen((v) => !v)}
            title={workspace || '选择工作区目录'}
          >
            <FolderKanban size={13} color="var(--bsb-primary)" />
            <span className="bsb-truncate">
              {workspace ? getBaseName(workspace) || workspace : '选择工作区…'}
            </span>
            <ChevronDown size={12} color="var(--bsb-fg-muted)" />
          </button>

          {dropdownOpen && (
            <div className={styles.wsDropdown}>
              {hostWorkspaces.length > 0 && (
                <>
                  <div className={styles.wsGroupLabel}>当前 Antigravity 对话工作区</div>
                  {hostWorkspaces.map((ws) => (
                    <button
                      key={`host-${ws}`}
                      className={`${styles.wsOption} ${ws.toLowerCase() === workspace.toLowerCase() ? styles.wsOptionActive : ''}`}
                      onClick={() => {
                        void switchWorkspace(ws);
                        setDropdownOpen(false);
                      }}
                    >
                      <span className={styles.wsOptionName}>{getBaseName(ws) || ws}</span>
                      <span className={styles.wsOptionPath}>{ws}</span>
                    </button>
                  ))}
                </>
              )}

              {recentWorkspaces.length > 0 && (
                <>
                  <div className={styles.wsGroupLabel}>最近打开的工作区</div>
                  {recentWorkspaces.slice(0, 8).map((ws) => (
                    <button
                      key={`recent-${ws}`}
                      className={`${styles.wsOption} ${ws.toLowerCase() === workspace.toLowerCase() ? styles.wsOptionActive : ''}`}
                      onClick={() => {
                        void switchWorkspace(ws);
                        setDropdownOpen(false);
                      }}
                    >
                      <span className={styles.wsOptionName}>{getBaseName(ws) || ws}</span>
                      <span className={styles.wsOptionPath}>{ws}</span>
                    </button>
                  ))}
                </>
              )}

              <form className={styles.wsCustomForm} onSubmit={(e) => void handleCustomSubmit(e)}>
                <input
                  aria-label="工作区路径"
                  value={customPath}
                  onChange={(e) => setCustomPath(e.target.value)}
                  placeholder="输入本地文件夹绝对路径…"
                  className={styles.wsCustomInput}
                />
                <button type="submit" aria-label="打开工作区" className="bsb-btn bsb-btn-primary">
                  打开
                </button>
              </form>
            </div>
          )}
        </div>
      </div>

      <div className={styles.topRight}>
        <button
          className="bsb-icon-btn"
          aria-label="开始页"
          title="开始页"
          onClick={() => openSingletonTab('start', '开始页')}
        >
          <Home size={14} />
        </button>

        {enabledTabs.git !== false && (
          <button
            className="bsb-icon-btn"
            aria-label="打开 Git 工作台"
            title="Git 源代码管理与提交图谱"
            onClick={() => openSingletonTab('git', 'Git')}
          >
            <GitBranch size={14} />
          </button>
        )}

        {enabledTabs.search !== false && (
          <button
            className="bsb-icon-btn"
            aria-label="打开全局搜索"
            title="全局搜索（Ctrl+Shift+F） / 快速跳文件（Alt+P）"
            onClick={() => openSingletonTab('search', '全局搜索')}
            onContextMenu={(e) => {
              e.preventDefault();
              setQuickOpenVisible(true);
            }}
          >
            <Search size={14} />
          </button>
        )}

        <button
          className="bsb-icon-btn"
          aria-label="刷新工作区"
          title="手动刷新文件树与 Git 状态"
          onClick={() => {
            bumpFsRevision();
            bumpGitRevision();
            pushToast('已刷新工作区数据', 'info');
          }}
        >
          <RefreshCw size={14} />
        </button>

        <button
          className="bsb-icon-btn"
          aria-label="打开侧边栏设置"
          title="侧边栏设置"
          onClick={() => openSingletonTab('settings', '设置')}
        >
          <Settings size={14} />
        </button>

        <span className={`${styles.liveDot} ${liveClass}`} title={liveTitle} />
      </div>
    </header>
  );
}
