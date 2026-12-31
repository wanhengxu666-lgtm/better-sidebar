import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  AtSign,
  ExternalLink,
  RefreshCw,
  Save,
} from 'lucide-react';
import type { FileReadResult, TabItem } from '../../shared/types.js';
import { ApiError, apiClient } from '../core/api-client.js';
import { attachToConversation, openInNativeFileTab } from '../core/host-bridge.js';
import { workbenchRegistry, type SelectionRange } from '../core/registry.js';
import { useWorkbenchStore } from '../store/workbench-store.js';
import styles from './editor.module.css';

export function FileEditorHost({ paneId, tab }: { paneId: string; tab: TabItem }) {
  const workspace = useWorkbenchStore((s) => s.workspace);
  const theme = useWorkbenchStore((s) => s.theme);
  const settings = useWorkbenchStore((s) => s.settings);
  const markTabDirty = useWorkbenchStore((s) => s.markTabDirty);
  const updateSettings = useWorkbenchStore((s) => s.updateSettings);
  const bumpGitRevision = useWorkbenchStore((s) => s.bumpGitRevision);
  const pushToast = useWorkbenchStore((s) => s.pushToast);
  const requestConfirm = useWorkbenchStore((s) => s.requestConfirm);

  const filePath = tab.path ?? '';
  const [file, setFile] = useState<FileReadResult | null>(null);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [selection, setSelection] = useState<SelectionRange | null>(null);

  const savedContentRef = useRef('');
  const dirtyRef = useRef(false);

  const loadFile = useCallback(
    async (ignoreDirty = false) => {
      if (!workspace || !filePath) return;
      if (dirtyRef.current && !ignoreDirty) {
        requestConfirm({
          title: '存在未保存修改',
          message: `重新加载「${filePath}」将丢弃当前未保存内容，确定继续吗？`,
          confirmLabel: '丢弃并刷新',
          danger: true,
          onConfirm: () => loadFile(true),
        });
        return;
      }
      setLoading(true);
      setError('');
      setConflict(false);
      try {
        const res = await apiClient.readFile(workspace, filePath);
        setFile(res);
        const content = res.content ?? '';
        savedContentRef.current = content;
        dirtyRef.current = false;
        setDraft(content);
        markTabDirty(tab.id, false);
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : '读取文件失败');
      } finally {
        setLoading(false);
      }
    },
    [workspace, filePath, markTabDirty, tab.id, requestConfirm],
  );

  useEffect(() => {
    void loadFile(true);
  }, [workspace, filePath]);

  const handleDraftChange = (next: string) => {
    setDraft(next);
    const isDirty = next !== savedContentRef.current;
    if (isDirty !== dirtyRef.current) {
      dirtyRef.current = isDirty;
      markTabDirty(tab.id, isDirty);
    }
  };

  const handleSave = useCallback(
    async (force = false) => {
      if (!workspace || !file || file.isBinary || file.tooLarge || saving) return;
      setSaving(true);
      try {
        const res = await apiClient.writeFile({
          workspace,
          path: file.path,
          content: draft,
          expectedHash: file.hash,
          force,
          eol: file.eol,
          hasBom: file.hasBom,
        });
        savedContentRef.current = draft;
        dirtyRef.current = false;
        setConflict(false);
        setFile((prev) =>
          prev ? { ...prev, hash: res.hash, mtimeMs: res.mtimeMs, size: res.size } : prev,
        );
        markTabDirty(tab.id, false);
        bumpGitRevision();
        pushToast(`已保存 ${file.name}`, 'success');
      } catch (err: unknown) {
        if (err instanceof ApiError && err.status === 409) {
          setConflict(true);
          pushToast('文件在磁盘上已被外部修改，请决定刷新还是强制覆盖', 'warning');
        } else {
          pushToast(`保存失败：${err instanceof Error ? err.message : String(err)}`, 'error');
        }
      } finally {
        setSaving(false);
      }
    },
    [workspace, file, draft, saving, markTabDirty, tab.id, bumpGitRevision, pushToast],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        if (dirtyRef.current) {
          e.preventDefault();
          void handleSave(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleSave]);

  const handleQuoteToConversation = async () => {
    if (!file) return;
    const res = await attachToConversation({
      relPath: file.path,
      absPath: file.absPath,
      selection: selection?.text,
      lineStart: selection?.lineStart,
      lineEnd: selection?.lineEnd,
    });
    pushToast(
      res.mode === 'pill'
        ? `已将 ${res.label} 挂入 Antigravity 输入框胶囊`
        : `已复制引用 @${res.label} 到剪贴板`,
      'success',
    );
  };

  if (loading && !file) {
    return <div style={{ padding: 18, color: 'var(--bsb-fg-muted)' }}>正在加载 {filePath}…</div>;
  }

  if (error) {
    return (
      <div style={{ padding: 18, color: 'var(--bsb-error)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div>无法读取文件：{error}</div>
        <div>
          <button className="bsb-btn" onClick={() => void loadFile(true)}>
            重试
          </button>
        </div>
      </div>
    );
  }

  if (!file) return null;

  const isDirty = draft !== savedContentRef.current;
  const resolvedViewer = workbenchRegistry.resolveFileViewer(file);

  return (
    <div className={styles.editorRoot}>
      <div className={styles.editorToolbar}>
        <div className={styles.toolbarLeft}>
          <span className="bsb-mono bsb-truncate" style={{ fontSize: 12, fontWeight: 600 }} title={file.absPath}>
            {file.path}
          </span>
          <span className={styles.fileMeta}>
            {(file.size / 1024).toFixed(1)} KiB · {file.eol === '\r\n' ? 'CRLF' : 'LF'}
            {file.hasBom ? ' · BOM' : ''}
          </span>
        </div>

        <div className={styles.toolbarRight}>
          <button
            className="bsb-btn"
            aria-label="添加到对话"
            title="将当前文件或选中代码挂入 Antigravity 输入框胶囊"
            onClick={() => void handleQuoteToConversation()}
          >
            <AtSign size={12} />
            {selection ? `引用 L${selection.lineStart}-${selection.lineEnd}` : '添加到对话'}
          </button>

          {!file.isBinary && !file.tooLarge && (
            <button
              className={`bsb-btn ${isDirty ? 'bsb-btn-primary' : ''}`}
              aria-label="保存文件"
              disabled={!isDirty || saving}
              title="保存修改（Ctrl+S）"
              onClick={() => void handleSave(false)}
            >
              <Save size={12} />
              {saving ? '保存中…' : '保存'}
            </button>
          )}

          <button
            className="bsb-icon-btn"
            title="在 Antigravity 原生标签页打开"
            onClick={() => {
              if (!openInNativeFileTab(file.absPath)) {
                const vscode = settings?.openWithApps.find((a) => a.id === 'vscode');
                if (vscode) {
                  void apiClient.openExternal(workspace, file.path, vscode.id, selection?.lineStart ?? 1);
                }
              }
            }}
          >
            <ExternalLink size={13} />
          </button>

          <button className="bsb-icon-btn" title="从磁盘手动刷新" onClick={() => void loadFile(false)}>
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      {conflict && (
        <div className={styles.conflictBanner}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <AlertTriangle size={14} color="var(--bsb-warning)" />
            检测到磁盘文件已在外部修改，为防数据丢失已拦截本次保存。
          </span>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="bsb-btn" onClick={() => void loadFile(true)}>
              放弃本地并重新加载
            </button>
            <button className="bsb-btn bsb-btn-danger" onClick={() => void handleSave(true)}>
              强制覆盖磁盘
            </button>
          </div>
        </div>
      )}

      <div className={styles.editorBody}>
        {resolvedViewer ? (
          resolvedViewer.render({
            workspace,
            paneId,
            tab,
            file,
            draft,
            theme,
            settings,
            onChange: handleDraftChange,
            onSave: () => void handleSave(false),
            onSelectionChange: setSelection,
            onMarkdownFontSizesChange: (ed, pv) =>
              void updateSettings({ markdown: { editorFontSize: ed, previewFontSize: pv } }),
          })
        ) : (
          <div style={{ padding: 20, color: 'var(--bsb-fg-muted)' }}>未找到匹配的文件预览器</div>
        )}
      </div>
    </div>
  );
}
