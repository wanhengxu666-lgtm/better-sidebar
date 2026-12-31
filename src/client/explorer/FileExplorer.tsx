import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  AtSign,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  File,
  FileCode2,
  FileJson,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Upload,
} from 'lucide-react';
import type { FileTreeNode, GitStatusCode } from '../../shared/types.js';
import { getExtension } from '../../shared/path-utils.js';
import { apiClient } from '../core/api-client.js';
import {
  attachToConversation,
  openInNativeFileTab,
  sendDirectlyToAgent,
} from '../core/host-bridge.js';
import { useWorkbenchStore } from '../store/workbench-store.js';
import { ContextMenu, type ContextMenuItem } from '../ui/ContextMenu.js';
import styles from './explorer.module.css';

function gitColorClass(code: GitStatusCode): string {
  switch (code) {
    case 'M':
      return styles.gitM;
    case 'A':
      return styles.gitA;
    case '?':
      return styles.gitUntracked;
    case 'D':
      return styles.gitD;
    case 'U':
      return styles.gitU;
    case 'R':
    case 'C':
      return styles.gitR;
    default:
      return '';
  }
}

function NodeIcon({ node, expanded }: { node: FileTreeNode; expanded: boolean }) {
  if (node.isDir) {
    return expanded ? (
      <FolderOpen size={14} color="var(--bsb-primary)" style={{ flexShrink: 0 }} />
    ) : (
      <Folder size={14} color="var(--bsb-fg-muted)" style={{ flexShrink: 0 }} />
    );
  }
  const ext = getExtension(node.name);
  if (ext === '.json' || ext === '.jsonl') {
    return <FileJson size={13} color="var(--bsb-warning)" style={{ flexShrink: 0 }} />;
  }
  if (ext === '.md' || ext === '.txt') {
    return <FileText size={13} color="var(--bsb-info)" style={{ flexShrink: 0 }} />;
  }
  if (['.ts', '.tsx', '.js', '.jsx', '.py', '.go', '.rs', '.html', '.css'].includes(ext)) {
    return <FileCode2 size={13} color="var(--bsb-primary)" style={{ flexShrink: 0 }} />;
  }
  return <File size={13} color="var(--bsb-fg-muted)" style={{ flexShrink: 0 }} />;
}

async function readDroppedEntries(
  dataTransfer: DataTransfer,
): Promise<Array<{ relPath: string; contentBase64: string }>> {
  const results: Array<{ relPath: string; contentBase64: string }> = [];

  const fileToBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result ?? '');
        const comma = res.indexOf(',');
        resolve(comma >= 0 ? res.slice(comma + 1) : res);
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });

  const walkEntry = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const fileEntry = entry as FileSystemFileEntry;
      const file = await new Promise<File>((res, rej) => fileEntry.file(res, rej));
      const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
      results.push({ relPath, contentBase64: await fileToBase64(file) });
    } else if (entry.isDirectory) {
      const dirEntry = entry as FileSystemDirectoryEntry;
      const reader = dirEntry.createReader();
      const readBatch = (): Promise<FileSystemEntry[]> =>
        new Promise((res, rej) => reader.readEntries(res, rej));
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      while (true) {
        const batch = await readBatch();
        if (batch.length === 0) break;
        for (const child of batch) {
          await walkEntry(child, nextPrefix);
        }
      }
    }
  };

  const items = Array.from(dataTransfer.items ?? []);
  const entries = items
    .map((it) => (typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null))
    .filter((e): e is FileSystemEntry => e !== null);

  if (entries.length > 0) {
    for (const entry of entries) {
      await walkEntry(entry, '');
    }
  } else {
    for (const file of Array.from(dataTransfer.files ?? [])) {
      results.push({ relPath: file.name, contentBase64: await fileToBase64(file) });
    }
  }
  return results;
}

export function FileExplorer() {
  const workspace = useWorkbenchStore((s) => s.workspace);
  const settings = useWorkbenchStore((s) => s.settings);
  const expandedDirs = useWorkbenchStore((s) => s.expandedDirs);
  const fsRevision = useWorkbenchStore((s) => s.fsRevision);
  const toggleExpandedDir = useWorkbenchStore((s) => s.toggleExpandedDir);
  const openFile = useWorkbenchStore((s) => s.openFile);
  const updateSettings = useWorkbenchStore((s) => s.updateSettings);
  const bumpFsRevision = useWorkbenchStore((s) => s.bumpFsRevision);
  const pushToast = useWorkbenchStore((s) => s.pushToast);
  const requestConfirm = useWorkbenchStore((s) => s.requestConfirm);

  const [dirCache, setDirCache] = useState<Record<string, FileTreeNode[]>>({});
  const [filterText, setFilterText] = useState('');
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [isDragOver, setIsDragOver] = useState(false);
  const [menuState, setMenuState] = useState<{ x: number; y: number; node: FileTreeNode } | null>(
    null,
  );

  const showHidden = settings?.showHiddenAndIgnored ?? false;

  const loadDir = useCallback(
    async (dirRel: string) => {
      if (!workspace) return;
      try {
        const res = await apiClient.getTree(workspace, dirRel, showHidden);
        setDirCache((prev) => ({ ...prev, [dirRel]: res.entries }));
      } catch (err: unknown) {
        if (dirRel === '') {
          pushToast(
            `读取目录失败：${err instanceof Error ? err.message : String(err)}`,
            'error',
          );
        }
      }
    },
    [workspace, showHidden, pushToast],
  );

  // Load root & all expanded directories whenever workspace, showHidden, or fsRevision changes
  useEffect(() => {
    if (!workspace) {
      setDirCache({});
      return;
    }
    const targets = ['', ...expandedDirs];
    void Promise.all(targets.map((d) => loadDir(d)));
  }, [workspace, showHidden, fsRevision, expandedDirs, loadDir]);

  const handleToggleDir = (node: FileTreeNode) => {
    toggleExpandedDir(node.path);
  };

  const handleCreate = async (kind: 'file' | 'dir', baseDir = '') => {
    if (!workspace) return;
    const label = kind === 'dir' ? '文件夹' : '文件';
    const raw = window.prompt(`新建${label}（相对于 ${baseDir || '工作区根目录'}）：`);
    if (!raw || !raw.trim()) return;
    const rel = baseDir ? `${baseDir}/${raw.trim()}` : raw.trim();
    try {
      const created = await apiClient.createEntry(workspace, rel, kind);
      bumpFsRevision();
      pushToast(`已创建${label}：${created.path}`, 'success');
      if (kind === 'file') openFile(created.path);
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : '创建失败', 'error');
    }
  };

  const handleRename = async (node: FileTreeNode) => {
    if (!workspace) return;
    const nextPath = window.prompt('输入新路径/文件名：', node.path);
    if (!nextPath || !nextPath.trim() || nextPath.trim() === node.path) return;
    try {
      await apiClient.renameEntry(workspace, node.path, nextPath.trim());
      bumpFsRevision();
      pushToast(`已重命名为 ${nextPath.trim()}`, 'success');
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : '重命名失败', 'error');
    }
  };

  const handleDelete = (node: FileTreeNode) => {
    if (!workspace) return;
    requestConfirm({
      title: '确认移入回收站',
      message: `确定将「${node.path}」移入系统回收站吗？`,
      confirmLabel: '移入回收站',
      danger: true,
      onConfirm: async () => {
        try {
          const res = await apiClient.deleteEntry(workspace, node.path, false);
          bumpFsRevision();
          pushToast(
            res.recycled ? `已移入回收站：${res.path}` : `已删除：${res.path}`,
            'success',
          );
        } catch (err: unknown) {
          pushToast(err instanceof Error ? err.message : '删除失败', 'error');
        }
      },
    });
  };

  const handleAttach = async (node: FileTreeNode) => {
    const res = await attachToConversation({ relPath: node.path, absPath: node.absPath });
    pushToast(
      res.mode === 'pill'
        ? `已将 ${res.label} 挂入 Antigravity 输入框胶囊`
        : `已复制引用 @${res.label} 到剪贴板`,
      'success',
    );
  };

  const handleSendDirect = async (node: FileTreeNode) => {
    try {
      await sendDirectlyToAgent(`请查看并分析工作区文件：${node.path}`);
      pushToast(`已发送 ${node.name} 给当前对话 Agent`, 'success');
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : '发送失败', 'error');
    }
  };

  const handleZipDownload = async (paths: string[]) => {
    if (!workspace || paths.length === 0) return;
    try {
      const filename = await apiClient.downloadZip(workspace, paths);
      pushToast(`已打包下载：${filename}`, 'success');
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : 'Zip 打包失败', 'error');
    }
  };

  const handleDropUpload = async (e: React.DragEvent, targetDir = '') => {
    if (e.dataTransfer.types.includes('application/x-bsb-tab')) return;
    e.preventDefault();
    setIsDragOver(false);
    if (!workspace) return;
    try {
      const files = await readDroppedEntries(e.dataTransfer);
      if (files.length === 0) return;
      const res = await apiClient.uploadFiles(workspace, targetDir, files);
      bumpFsRevision();
      pushToast(`已上传 ${res.count} 个文件到 ${targetDir || '工作区根目录'}`, 'success');
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : '上传失败', 'error');
    }
  };

  const toggleSelectPath = (path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const buildContextMenu = (node: FileTreeNode): ContextMenuItem[] => {
    const apps = settings?.openWithApps ?? [];
    const items: ContextMenuItem[] = [
      {
        id: 'attach',
        label: '添加到对话（挂入输入框胶囊）',
        onSelect: () => void handleAttach(node),
      },
      {
        id: 'send-direct',
        label: '立即发送给 Agent',
        onSelect: () => void handleSendDirect(node),
      },
      { id: 'sep1', separator: true },
    ];

    if (!node.isDir) {
      items.push({
        id: 'open-native',
        label: '在 Antigravity 原生标签打开',
        onSelect: () => {
          if (!openInNativeFileTab(node.absPath)) {
            pushToast('当前不在 Antigravity 侧面板宿主中', 'warning');
          }
        },
      });
    }

    for (const app of apps) {
      items.push({
        id: `ext-${app.id}`,
        label: `打开方式：${app.label}`,
        onSelect: () => {
          void apiClient
            .openExternal(workspace, node.path, app.id)
            .then(() => pushToast(`已通过 ${app.label} 打开`, 'info'))
            .catch((err: unknown) =>
              pushToast(err instanceof Error ? err.message : '外部打开失败', 'error'),
            );
        },
      });
    }

    items.push(
      { id: 'sep2', separator: true },
      ...(node.isDir
        ? [
            {
              id: 'new-file',
              label: '在此目录新建文件…',
              onSelect: () => void handleCreate('file', node.path),
            },
            {
              id: 'new-dir',
              label: '在此目录新建文件夹…',
              onSelect: () => void handleCreate('dir', node.path),
            },
          ]
        : []),
      {
        id: 'zip',
        label: '打包下载为 Zip',
        onSelect: () => void handleZipDownload([node.path]),
      },
      {
        id: 'copy-rel',
        label: '复制相对路径',
        onSelect: () => {
          void navigator.clipboard?.writeText(node.path);
          pushToast(`已复制：${node.path}`, 'info');
        },
      },
      {
        id: 'copy-abs',
        label: '复制绝对路径',
        onSelect: () => {
          void navigator.clipboard?.writeText(node.absPath);
          pushToast('已复制绝对路径', 'info');
        },
      },
      { id: 'sep3', separator: true },
      {
        id: 'rename',
        label: '重命名…',
        onSelect: () => void handleRename(node),
      },
      {
        id: 'delete',
        label: '移入回收站…',
        danger: true,
        onSelect: () => handleDelete(node),
      },
    );
    return items;
  };

  const renderNodes = (dirRel: string, depth: number): React.ReactNode => {
    const list = dirCache[dirRel] ?? [];
    const q = filterText.trim().toLowerCase();
    const filtered = q ? list.filter((n) => n.isDir || n.name.toLowerCase().includes(q)) : list;

    return filtered.map((node) => {
      const isExpanded = node.isDir && expandedDirs.includes(node.path);
      const isSelected = selectedPaths.has(node.path);
      const colorCls = gitColorClass(node.gitStatus);

      return (
        <div key={node.path}>
          <div
            role="treeitem"
            aria-label={node.path}
            className={`${styles.treeRow} ${isSelected ? styles.treeRowSelected : ''} ${node.ignored ? styles.treeRowIgnored : ''}`}
            style={{ paddingLeft: 6 + depth * 14 }}
            onClick={() => {
              if (multiSelectMode) {
                toggleSelectPath(node.path);
                return;
              }
              if (node.isDir) handleToggleDir(node);
              else openFile(node.path);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenuState({ x: e.clientX, y: e.clientY, node });
            }}
          >
            {multiSelectMode && (
              <input
                type="checkbox"
                checked={isSelected}
                onChange={() => toggleSelectPath(node.path)}
                onClick={(e) => e.stopPropagation()}
              />
            )}

            <span style={{ width: 14, display: 'inline-flex', justifyContent: 'center', flexShrink: 0 }}>
              {node.isDir ? (
                isExpanded ? (
                  <ChevronDown size={13} color="var(--bsb-fg-muted)" />
                ) : (
                  <ChevronRight size={13} color="var(--bsb-fg-muted)" />
                )
              ) : null}
            </span>

            <NodeIcon node={node} expanded={isExpanded} />
            <span className={`${styles.rowName} ${colorCls}`} title={node.path}>
              {node.name}
            </span>

            <span className={styles.rowHoverActions}>
              <button
                className="bsb-icon-btn"
                style={{ width: 20, height: 20 }}
                title="添加到对话（挂入输入框胶囊）"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleAttach(node);
                }}
              >
                <AtSign size={12} />
              </button>
            </span>

            {node.gitStatus && (
              <span className={`${styles.gitCode} ${colorCls}`}>{node.gitStatus}</span>
            )}
          </div>

          {isExpanded && renderNodes(node.path, depth + 1)}
        </div>
      );
    });
  };

  return (
    <div
      className={styles.explorerRoot}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragOver(false);
      }}
      onDrop={(e) => void handleDropUpload(e, '')}
    >
      <div className={styles.explorerToolbar}>
        <span className={styles.toolbarTitle}>资源管理器</span>
        <div className={styles.toolbarActions}>
          <button
            className="bsb-icon-btn"
            title="新建文件"
            onClick={() => void handleCreate('file', '')}
          >
            <FilePlus size={13} />
          </button>
          <button
            className="bsb-icon-btn"
            title="新建文件夹"
            onClick={() => void handleCreate('dir', '')}
          >
            <FolderPlus size={13} />
          </button>
          <button
            className={`bsb-icon-btn ${multiSelectMode ? 'active' : ''}`}
            title="多选打包 Zip 下载"
            onClick={() => {
              setMultiSelectMode((v) => !v);
              setSelectedPaths(new Set());
            }}
          >
            <CheckSquare size={13} />
          </button>
          <button
            className={`bsb-icon-btn ${showHidden ? 'active' : ''}`}
            title={showHidden ? '隐藏忽略及点开头文件' : '显示隐藏及忽略文件（如 .env / .gitignore）'}
            onClick={() => void updateSettings({ showHiddenAndIgnored: !showHidden })}
          >
            {showHidden ? <Eye size={13} /> : <EyeOff size={13} />}
          </button>
          <button className="bsb-icon-btn" title="刷新目录树" onClick={() => bumpFsRevision()}>
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <div className={styles.filterBar}>
        <input
          aria-label="筛选文件树"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder="筛选当前已展开文件…"
          className={styles.filterInput}
        />
      </div>

      {multiSelectMode && (
        <div className={styles.selectBar}>
          <span>已选 {selectedPaths.size} 项</span>
          <button
            className="bsb-btn bsb-btn-primary"
            style={{ padding: '2px 8px' }}
            disabled={selectedPaths.size === 0}
            onClick={() => void handleZipDownload([...selectedPaths])}
          >
            <Archive size={12} /> 打包 Zip
          </button>
        </div>
      )}

      <div className={styles.treeScroll}>
        {!workspace ? (
          <div style={{ padding: 14, fontSize: 12, color: 'var(--bsb-fg-muted)' }}>
            请先在顶栏选择工作区目录
          </div>
        ) : (dirCache[''] ?? []).length === 0 ? (
          <div style={{ padding: 14, fontSize: 12, color: 'var(--bsb-fg-muted)' }}>
            目录为空或正在加载…
          </div>
        ) : (
          renderNodes('', 0)
        )}
      </div>

      {isDragOver && (
        <div className={styles.uploadOverlay}>
          <Upload size={22} color="var(--bsb-primary)" />
          <span>松开即可上传文件或整个文件夹到工作区</span>
        </div>
      )}

      {menuState && (
        <ContextMenu
          x={menuState.x}
          y={menuState.y}
          items={buildContextMenu(menuState.node)}
          onClose={() => setMenuState(null)}
        />
      )}
    </div>
  );
}
