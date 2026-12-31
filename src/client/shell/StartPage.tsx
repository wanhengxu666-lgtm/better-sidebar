import {
  Clock,
  FileCode2,
  FolderTree,
  GitBranch,
  Search,
  Settings,
  Sparkles,
} from 'lucide-react';
import { getBaseName } from '../../shared/path-utils.js';
import { useWorkbenchStore } from '../store/workbench-store.js';
import styles from './shell.module.css';

export function StartPage() {
  const workspace = useWorkbenchStore((s) => s.workspace);
  const settings = useWorkbenchStore((s) => s.settings);
  const recentFiles = useWorkbenchStore((s) => s.recentFiles);
  const openFile = useWorkbenchStore((s) => s.openFile);
  const openSingletonTab = useWorkbenchStore((s) => s.openSingletonTab);
  const setMergedTreeOpen = useWorkbenchStore((s) => s.setMergedTreeOpen);
  const setQuickOpenVisible = useWorkbenchStore((s) => s.setQuickOpenVisible);

  const cards = settings?.startPageCards ?? ['files', 'git', 'search', 'recent', 'settings'];
  const fileTreeMode = settings?.fileTreeMode ?? 'merged';

  const renderCard = (cardId: string) => {
    switch (cardId) {
      case 'files':
        return (
          <button
            key={cardId}
            className={`${styles.startCard} ${styles.startCardClickable}`}
            onClick={() => {
              if (fileTreeMode === 'merged') {
                setMergedTreeOpen(true);
                setQuickOpenVisible(true);
              } else {
                openSingletonTab('explorer', '文件树');
              }
            }}
          >
            <div className={styles.cardTitleRow}>
              <FolderTree size={16} color="var(--bsb-primary)" />
              <span>文件工作台与预览</span>
            </div>
            <p className={styles.cardDesc}>
              双模式文件树、Git 着色、CodeMirror 6 编辑、Markdown/Mermaid/HTML 沙箱与 JSONL 卡片。
            </p>
          </button>
        );
      case 'git':
        return (
          <button
            key={cardId}
            className={`${styles.startCard} ${styles.startCardClickable}`}
            onClick={() => openSingletonTab('git', 'Git')}
          >
            <div className={styles.cardTitleRow}>
              <GitBranch size={16} color="var(--bsb-git-a)" />
              <span>Git 变更与提交图谱</span>
            </div>
            <p className={styles.cardDesc}>
              源码分组、内联/双栏 Diff、本会话 AI 改动视角与只读多泳道 Git Commit Graph。
            </p>
          </button>
        );
      case 'search':
        return (
          <button
            key={cardId}
            className={`${styles.startCard} ${styles.startCardClickable}`}
            onClick={() => openSingletonTab('search', '全局搜索')}
          >
            <div className={styles.cardTitleRow}>
              <Search size={16} color="var(--bsb-info)" />
              <span>全局文本与文件搜索</span>
            </div>
            <p className={styles.cardDesc}>
              优先使用 git grep 极速检索，支持正则与大小写过滤，点击直达对应代码行。
            </p>
          </button>
        );
      case 'recent':
        return (
          <div key={cardId} className={styles.startCard}>
            <div className={styles.cardTitleRow}>
              <Clock size={16} color="var(--bsb-warning)" />
              <span>最近打开的文件</span>
            </div>
            {recentFiles.length === 0 ? (
              <p className={styles.cardDesc}>暂无记录，按 Alt+P 或在左侧文件树点选文件开始编辑。</p>
            ) : (
              <div className={styles.recentList}>
                {recentFiles.slice(0, 6).map((rel) => (
                  <button
                    key={rel}
                    className={styles.recentItem}
                    title={rel}
                    onClick={() => openFile(rel)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                      <FileCode2 size={12} />
                      <span className="bsb-truncate">{getBaseName(rel)}</span>
                    </span>
                    <span className="bsb-truncate" style={{ fontSize: 11, color: 'var(--bsb-fg-muted)' }}>
                      {rel}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      case 'settings':
        return (
          <button
            key={cardId}
            className={`${styles.startCard} ${styles.startCardClickable}`}
            onClick={() => openSingletonTab('settings', '设置')}
          >
            <div className={styles.cardTitleRow}>
              <Settings size={16} color="var(--bsb-fg-muted)" />
              <span>侧边栏设置与定制</span>
            </div>
            <p className={styles.cardDesc}>
              切换合并/分栏模式、自定义排除规则、白名单目录、HTML 沙箱权限与外部打开应用。
            </p>
          </button>
        );
      default:
        return null;
    }
  };

  return (
    <div className={styles.startPage}>
      <div className={styles.startHeader}>
        <div>
          <h2 className={styles.startTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Sparkles size={18} color="var(--bsb-primary)" />
            Better Sidebar 工作台
          </h2>
          <p className={styles.startSub}>
            当前工作区：<span className="bsb-mono">{workspace || '未绑定（请在左上角选择目录）'}</span>
          </p>
        </div>
        <button className="bsb-btn bsb-btn-primary" onClick={() => setQuickOpenVisible(true)}>
          快速打开文件 (Alt+P)
        </button>
      </div>

      <div className={styles.cardGrid}>{cards.map(renderCard)}</div>

      <div className={styles.shortcutBar}>
        <span>
          <span className={styles.kbd}>Alt+P</span> 工作台快找文件
        </span>
        <span>
          <span className={styles.kbd}>Ctrl+Shift+F</span> 全局搜索
        </span>
        <span>
          <span className={styles.kbd}>Ctrl+S</span> 保存文件
        </span>
        <span>
          <span className={styles.kbd}>Alt+W</span> / 中键 关闭内部页签
        </span>
        <span>
          <span className={styles.kbd}>Ctrl+Enter</span> Git 提交
        </span>
        <span>拖动标签到窗格边缘可分屏</span>
      </div>
    </div>
  );
}
