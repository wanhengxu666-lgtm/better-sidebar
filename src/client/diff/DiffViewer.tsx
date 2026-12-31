import { useEffect, useMemo, useState } from 'react';
import { AtSign, FileCode2, RefreshCw } from 'lucide-react';
import type { GitDiffFile, GitDiffLine, TabItem } from '../../shared/types.js';
import { apiClient } from '../core/api-client.js';
import { attachToConversation } from '../core/host-bridge.js';
import { useWorkbenchStore } from '../store/workbench-store.js';
import styles from './diff.module.css';

interface SplitRow {
  left: GitDiffLine | null;
  right: GitDiffLine | null;
  isBanner?: boolean;
  bannerText?: string;
}

function buildSplitRows(lines: readonly GitDiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.type === 'hunk' || line.type === 'meta') {
      rows.push({ left: null, right: null, isBanner: true, bannerText: line.content });
      i++;
      continue;
    }
    if (line.type === 'context') {
      rows.push({ left: line, right: line });
      i++;
      continue;
    }
    // Pair consecutive dels and adds side by side
    const dels: GitDiffLine[] = [];
    const adds: GitDiffLine[] = [];
    while (i < lines.length && lines[i].type === 'del') {
      dels.push(lines[i++]);
    }
    while (i < lines.length && lines[i].type === 'add') {
      adds.push(lines[i++]);
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return rows;
}

export function DiffViewer({
  diff,
  title,
  onOpenFile,
  onRefresh,
  onQuote,
}: {
  diff: GitDiffFile;
  title?: string;
  onOpenFile?: () => void;
  onRefresh?: () => void;
  onQuote?: () => void;
}) {
  const [layout, setLayout] = useState<'inline' | 'split'>('inline');
  const splitRows = useMemo(() => buildSplitRows(diff.lines), [diff.lines]);

  return (
    <div className={styles.diffRoot}>
      <div className={styles.diffToolbar}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <span className="bsb-mono bsb-truncate" style={{ fontSize: 12, fontWeight: 600 }}>
            {title || diff.path}
          </span>
          <span className={styles.statAdd}>+{diff.additions}</span>
          <span className={styles.statDel}>-{diff.deletions}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            className="bsb-btn"
            onClick={() => setLayout((l) => (l === 'inline' ? 'split' : 'inline'))}
          >
            {layout === 'inline' ? '切换双栏 Diff' : '切换内联 Diff'}
          </button>
          {onQuote && (
            <button className="bsb-btn" onClick={onQuote} title="将当前改动文件挂入对话输入框胶囊">
              <AtSign size={12} /> 引用到对话
            </button>
          )}
          {onOpenFile && (
            <button className="bsb-btn" onClick={onOpenFile}>
              <FileCode2 size={12} /> 打开源码
            </button>
          )}
          {onRefresh && (
            <button className="bsb-icon-btn" onClick={onRefresh} title="刷新 Diff">
              <RefreshCw size={13} />
            </button>
          )}
        </div>
      </div>

      <div className={styles.diffScroll}>
        {diff.lines.length === 0 ? (
          <div style={{ padding: 20, color: 'var(--bsb-fg-muted)', textAlign: 'center' }}>
            无文本差异
          </div>
        ) : layout === 'inline' ? (
          <table className={styles.diffTable}>
            <tbody>
              {diff.lines.map((line, idx) => {
                const rowCls =
                  line.type === 'add'
                    ? styles.diffRowAdd
                    : line.type === 'del'
                      ? styles.diffRowDel
                      : line.type === 'hunk'
                        ? styles.diffRowHunk
                        : line.type === 'meta'
                          ? styles.diffRowMeta
                          : '';
                const sign = line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' ';
                return (
                  <tr key={idx} className={rowCls}>
                    <td className={styles.lnCell}>{line.oldLine ?? ''}</td>
                    <td className={styles.lnCell}>{line.newLine ?? ''}</td>
                    <td className={styles.signCell}>{sign}</td>
                    <td className={styles.codeCell}>{line.content}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <table className={styles.diffTable}>
            <tbody>
              {splitRows.map((row, idx) =>
                row.isBanner ? (
                  <tr key={idx} className={styles.diffRowHunk}>
                    <td colSpan={4} className={styles.codeCell}>
                      {row.bannerText}
                    </td>
                  </tr>
                ) : (
                  <tr key={idx}>
                    <td
                      className={`${styles.lnCell} ${row.left?.type === 'del' ? styles.diffRowDel : ''}`}
                    >
                      {row.left?.oldLine ?? ''}
                    </td>
                    <td
                      className={`${styles.codeCell} ${row.left?.type === 'del' ? styles.diffRowDel : ''}`}
                      style={{
                        width: 'calc(50% - 44px)',
                        borderRight: '1px solid var(--bsb-border)',
                      }}
                    >
                      {row.left?.content ?? ''}
                    </td>
                    <td
                      className={`${styles.lnCell} ${row.right?.type === 'add' ? styles.diffRowAdd : ''}`}
                    >
                      {row.right?.newLine ?? ''}
                    </td>
                    <td
                      className={`${styles.codeCell} ${row.right?.type === 'add' ? styles.diffRowAdd : ''}`}
                      style={{ width: 'calc(50% - 44px)' }}
                    >
                      {row.right?.content ?? ''}
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

export function DiffTabView({ tab }: { paneId: string; tab: TabItem }) {
  const workspace = useWorkbenchStore((s) => s.workspace);
  const openFile = useWorkbenchStore((s) => s.openFile);
  const pushToast = useWorkbenchStore((s) => s.pushToast);

  const [diff, setDiff] = useState<GitDiffFile | null>(null);
  const [histContent, setHistContent] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'diff' | 'content'>('diff');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const repoRoot = tab.repoRoot ?? workspace;
  const filePath = tab.path ?? '';
  const commitHash = tab.commitHash;
  const staged = Boolean(tab.staged);

  const load = async () => {
    if (!workspace || !filePath) return;
    setLoading(true);
    setError('');
    try {
      if (commitHash) {
        const [d, c] = await Promise.all([
          apiClient.getGitCommitFileDiff(workspace, repoRoot, commitHash, filePath),
          apiClient
            .getGitCommitFileContent(workspace, repoRoot, commitHash, filePath)
            .then((r) => r.content)
            .catch(() => null),
        ]);
        setDiff(d);
        setHistContent(c);
      } else {
        const d = await apiClient.getGitDiff(workspace, repoRoot, filePath, staged);
        setDiff(d);
        setHistContent(null);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '读取 Diff 失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [workspace, repoRoot, filePath, commitHash, staged]);

  if (loading) return <div style={{ padding: 18, color: 'var(--bsb-fg-muted)' }}>加载 Diff 中…</div>;
  if (error) return <div style={{ padding: 18, color: 'var(--bsb-error)' }}>{error}</div>;
  if (!diff) return null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {commitHash && histContent !== null && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '4px 10px',
            borderBottom: '1px solid var(--bsb-border)',
            background: 'var(--bsb-card)',
            fontSize: 12,
          }}
        >
          <span className="bsb-badge bsb-mono">{commitHash.slice(0, 7)}</span>
          <button
            className={`bsb-btn ${viewMode === 'diff' ? 'bsb-btn-primary' : ''}`}
            onClick={() => setViewMode('diff')}
          >
            提交 Diff
          </button>
          <button
            className={`bsb-btn ${viewMode === 'content' ? 'bsb-btn-primary' : ''}`}
            onClick={() => setViewMode('content')}
          >
            该版本完整文件内容
          </button>
        </div>
      )}

      {viewMode === 'content' && histContent !== null ? (
        <pre
          style={{
            flex: 1,
            margin: 0,
            padding: 12,
            overflow: 'auto',
            fontFamily: 'var(--bsb-font-mono)',
            fontSize: 12,
            lineHeight: 1.5,
          }}
        >
          {histContent}
        </pre>
      ) : (
        <DiffViewer
          diff={diff}
          title={
            commitHash
              ? `${filePath} @ ${commitHash.slice(0, 7)}`
              : `${filePath} (${staged ? '已暂存' : '工作区改动'})`
          }
          onOpenFile={() => openFile(filePath)}
          onRefresh={() => void load()}
          onQuote={() => {
            void attachToConversation({
              relPath: filePath,
              absPath: `${repoRoot}\\${filePath.replace(/\//g, '\\')}`,
              note: commitHash ? `参考提交 ${commitHash.slice(0, 7)} 中对 ${filePath} 的改动` : `参考 ${filePath} 当前的 Git 改动`,
            }).then((res) =>
              pushToast(
                res.mode === 'pill' ? `已挂入胶囊：${res.label}` : `已复制引用：@${res.label}`,
                'success',
              ),
            );
          }}
        />
      )}
    </div>
  );
}
