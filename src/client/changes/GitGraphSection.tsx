import { useCallback, useEffect, useState } from 'react';
import { FileDiff, GitCommitHorizontal, RefreshCw, X } from 'lucide-react';
import type { GitCommitDetail, GitCommitNode, GitGraphResponse } from '../../shared/types.js';
import { apiClient } from '../core/api-client.js';
import { useWorkbenchStore } from '../store/workbench-store.js';
import styles from './changes.module.css';

const LANE_COLORS = [
  '#3b82f6',
  '#22c55e',
  '#f59e0b',
  '#a855f7',
  '#06b6d4',
  '#ec4899',
  '#f97316',
  '#14b8a6',
];

const ROW_H = 26;
const LANE_W = 14;
const PAD_X = 10;

function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    const now = Date.now();
    const diffMin = Math.floor((now - d.getTime()) / 60_000);
    if (diffMin < 60) return `${Math.max(1, diffMin)}分钟前`;
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return `${diffH}小时前`;
    const diffD = Math.floor(diffH / 24);
    if (diffD < 30) return `${diffD}天前`;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  } catch {
    return iso.slice(0, 10);
  }
}

function CommitLaneSvg({ commit, maxLanes }: { commit: GitCommitNode; maxLanes: number }) {
  const width = Math.max(28, PAD_X * 2 + maxLanes * LANE_W);
  const cx = PAD_X + commit.lane * LANE_W;
  const cy = ROW_H / 2;
  const nodeColor = LANE_COLORS[commit.colorIndex % LANE_COLORS.length];

  return (
    <svg width={width} height={ROW_H} style={{ flexShrink: 0, display: 'block' }}>
      {commit.edges.map((edge, idx) => {
        const x1 = PAD_X + edge.fromLane * LANE_W;
        const x2 = PAD_X + edge.toLane * LANE_W;
        const color = LANE_COLORS[edge.colorIndex % LANE_COLORS.length];
        if (edge.type === 'straight') {
          return (
            <line
              key={idx}
              x1={x1}
              y1={0}
              x2={x2}
              y2={ROW_H}
              stroke={color}
              strokeWidth={1.8}
              strokeOpacity={0.85}
            />
          );
        }
        if (edge.type === 'merge') {
          const d = `M ${x1} ${cy} C ${x1} ${ROW_H}, ${x2} ${cy}, ${x2} ${ROW_H}`;
          return (
            <path
              key={idx}
              d={d}
              fill="none"
              stroke={color}
              strokeWidth={1.7}
              strokeOpacity={0.85}
            />
          );
        }
        // branch
        const d = `M ${x1} 0 C ${x1} ${cy}, ${x2} 0, ${x2} ${cy}`;
        return (
          <path
            key={idx}
            d={d}
            fill="none"
            stroke={color}
            strokeWidth={1.7}
            strokeOpacity={0.85}
          />
        );
      })}
      <circle cx={cx} cy={cy} r={3.8} fill={nodeColor} stroke="var(--bsb-bg)" strokeWidth={1.3} />
    </svg>
  );
}

export function GitGraphSection({
  workspace,
  repoRoot,
  revision,
}: {
  workspace: string;
  repoRoot: string;
  revision: number;
}) {
  const openTab = useWorkbenchStore((s) => s.openTab);
  const pushToast = useWorkbenchStore((s) => s.pushToast);

  const [branchFilter, setBranchFilter] = useState('');
  const [authorFilter, setAuthorFilter] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [graph, setGraph] = useState<GitGraphResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [detail, setDetail] = useState<GitCommitDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const loadGraph = useCallback(
    async (append = false) => {
      if (!workspace || !repoRoot) return;
      setLoading(true);
      try {
        const res = await apiClient.getGitGraph({
          workspace,
          repoRoot,
          branch: branchFilter || undefined,
          author: authorFilter || undefined,
          search: searchFilter.trim() || undefined,
          skip: append ? graph?.nextSkip ?? 0 : 0,
          limit: 80,
        });
        if (append && graph) {
          setGraph({
            ...res,
            commits: [...graph.commits, ...res.commits],
          });
        } else {
          setGraph(res);
        }
      } catch (err: unknown) {
        pushToast(`加载提交图谱失败：${err instanceof Error ? err.message : String(err)}`, 'error');
      } finally {
        setLoading(false);
      }
    },
    [workspace, repoRoot, branchFilter, authorFilter, searchFilter, graph, pushToast],
  );

  useEffect(() => {
    void loadGraph(false);
  }, [workspace, repoRoot, branchFilter, authorFilter, revision]);

  useEffect(() => {
    setSelectedHash(null);
    setDetail(null);
  }, [workspace, repoRoot]);

  const handleSelectCommit = async (hash: string) => {
    if (selectedHash === hash) {
      setSelectedHash(null);
      setDetail(null);
      return;
    }
    setSelectedHash(hash);
    setDetailLoading(true);
    try {
      const d = await apiClient.getGitCommitDetail(workspace, repoRoot, hash);
      setDetail(d);
    } catch (err: unknown) {
      pushToast(`读取提交详情失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setDetailLoading(false);
    }
  };

  const commits = graph?.commits ?? [];
  const maxLanes = commits.reduce(
    (max, c) =>
      Math.max(
        max,
        c.lane + 1,
        ...c.edges.map((e) => Math.max(e.fromLane, e.toLane) + 1),
      ),
    1,
  );

  return (
    <div className={styles.graphPane}>
      <div className={styles.graphHeader}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600 }}>
          <GitCommitHorizontal size={14} color="var(--bsb-primary)" />
          只读 Git 提交图谱
          <span className="bsb-badge">{commits.length}</span>
        </span>

        <div className={styles.graphFilters}>
          <select
            aria-label="分支筛选"
            className={styles.graphSelect}
            value={branchFilter}
            title="无破坏性分支筛选（不切分支）"
            onChange={(e) => setBranchFilter(e.target.value)}
          >
            <option value="">全部分支</option>
            {(graph?.branches ?? []).map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            aria-label="作者筛选"
            className={styles.graphSelect}
            value={authorFilter}
            title="按作者筛选"
            onChange={(e) => setAuthorFilter(e.target.value)}
          >
            <option value="">全部作者</option>
            {(graph?.authors ?? []).map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <input
            aria-label="搜索提交信息"
            className={styles.graphSelect}
            style={{ width: 125 }}
            placeholder="搜提交信息…"
            value={searchFilter}
            onChange={(e) => setSearchFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadGraph(false);
            }}
          />

          <button className="bsb-icon-btn" title="刷新图谱" onClick={() => void loadGraph(false)}>
            <RefreshCw size={12} />
          </button>
        </div>
      </div>

      <div className={styles.graphContentSplit}>
        <div className={styles.graphList}>
          {commits.length === 0 ? (
            <div style={{ padding: 18, textAlign: 'center', color: 'var(--bsb-fg-muted)', fontSize: 12 }}>
              {loading ? '正在加载提交历史…' : '当前仓库暂无提交记录'}
            </div>
          ) : (
            <>
              {commits.map((c) => (
                <div
                  key={c.hash}
                  className={`${styles.commitRow} ${selectedHash === c.hash ? styles.commitRowSelected : ''}`}
                  onClick={() => void handleSelectCommit(c.hash)}
                  title={`${c.shortHash} · ${c.authorName} · ${c.subject}`}
                >
                  <CommitLaneSvg commit={c} maxLanes={Math.min(maxLanes, 8)} />

                  {c.refs.slice(0, 3).map((r) => (
                    <span
                      key={`${r.type}-${r.name}`}
                      className={`${styles.refPill} ${
                        r.type === 'head'
                          ? styles.refHead
                          : r.type === 'tag'
                            ? styles.refTag
                            : r.type === 'remote'
                              ? styles.refRemote
                              : styles.refLocal
                      }`}
                    >
                      {r.name}
                    </span>
                  ))}

                  <span className="bsb-truncate" style={{ flex: 1 }}>
                    {c.subject}
                  </span>

                  <span
                    className="bsb-truncate"
                    style={{ maxWidth: 85, fontSize: 11, color: 'var(--bsb-fg-muted)' }}
                  >
                    {c.authorName}
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--bsb-fg-muted)', flexShrink: 0 }}>
                    {formatShortDate(c.authorDate)}
                  </span>
                  <span
                    className="bsb-mono"
                    style={{ fontSize: 11, color: 'var(--bsb-fg-muted)', flexShrink: 0 }}
                  >
                    {c.shortHash}
                  </span>
                </div>
              ))}

              {graph?.hasMore && (
                <div style={{ padding: 8, textAlign: 'center' }}>
                  <button
                    className="bsb-btn"
                    disabled={loading}
                    onClick={() => void loadGraph(true)}
                  >
                    {loading ? '加载中…' : '加载更多提交'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {selectedHash && (
          <div className={styles.commitDetailDrawer}>
            <div className={styles.commitDetailHead}>
              <div style={{ minWidth: 0 }}>
                <span className="bsb-badge bsb-mono" style={{ marginRight: 6 }}>
                  {selectedHash.slice(0, 7)}
                </span>
                <strong style={{ fontSize: 12 }}>
                  {detail?.subject ?? (detailLoading ? '加载中…' : '')}
                </strong>
              </div>
              <button
                className="bsb-icon-btn"
                aria-label="关闭提交详情"
                title="关闭提交详情"
                onClick={() => {
                  setSelectedHash(null);
                  setDetail(null);
                }}
              >
                <X size={13} />
              </button>
            </div>

            {detail && (
              <div className={styles.commitDetailBody}>
                <div style={{ fontSize: 11, color: 'var(--bsb-fg-muted)' }}>
                  作者：{detail.authorName} &lt;{detail.authorEmail}&gt; ·{' '}
                  {new Date(detail.authorDate).toLocaleString('zh-CN')} · 共 {detail.files.length} 个改动文件
                </div>
                {detail.body && (
                  <pre
                    style={{
                      margin: 0,
                      padding: 6,
                      background: 'var(--bsb-bg)',
                      borderRadius: 4,
                      fontSize: 11,
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {detail.body}
                  </pre>
                )}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  {detail.files.map((f) => (
                    <button
                      key={f.path}
                      className={styles.fileRow}
                      style={{ paddingLeft: 6, width: '100%', textAlign: 'left' }}
                      onClick={() =>
                        openTab({
                          id: `commit-diff:${detail.hash}:${f.path}`,
                          kind: 'commit-diff',
                          title: `${f.path.split('/').pop()} @ ${detail.shortHash}`,
                          path: f.path,
                          repoRoot,
                          commitHash: detail.hash,
                        })
                      }
                    >
                      <FileDiff size={12} color="var(--bsb-primary)" />
                      <span
                        className="bsb-mono"
                        style={{
                          width: 14,
                          fontWeight: 700,
                          color:
                            f.status === 'A'
                              ? 'var(--bsb-git-a)'
                              : f.status === 'D'
                                ? 'var(--bsb-git-d)'
                                : 'var(--bsb-git-m)',
                        }}
                      >
                        {f.status}
                      </span>
                      <span className="bsb-truncate" style={{ flex: 1 }}>
                        {f.path}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--bsb-git-a)' }}>+{f.additions}</span>
                      <span style={{ fontSize: 11, color: 'var(--bsb-git-d)' }}>-{f.deletions}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
