import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  GitBranch,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import type {
  AiEditRecord,
  GitFileEntry,
  GitRepoInfo,
  GitStatusResponse,
} from '../../shared/types.js';
import { apiClient } from '../core/api-client.js';
import { getConversationId } from '../core/host-bridge.js';
import { useWorkbenchStore } from '../store/workbench-store.js';
import { GitGraphSection } from './GitGraphSection.js';
import styles from './changes.module.css';

export function GitWorkbenchView() {
  const workspace = useWorkbenchStore((s) => s.workspace);
  const gitRevision = useWorkbenchStore((s) => s.gitRevision);
  const openTab = useWorkbenchStore((s) => s.openTab);
  const openFile = useWorkbenchStore((s) => s.openFile);
  const bumpGitRevision = useWorkbenchStore((s) => s.bumpGitRevision);
  const bumpFsRevision = useWorkbenchStore((s) => s.bumpFsRevision);
  const pushToast = useWorkbenchStore((s) => s.pushToast);
  const requestConfirm = useWorkbenchStore((s) => s.requestConfirm);

  const [repos, setRepos] = useState<GitRepoInfo[]>([]);
  const [activeRepo, setActiveRepo] = useState('');
  const [status, setStatus] = useState<GitStatusResponse | null>(null);
  const [lens, setLens] = useState<'all' | 'ai'>('all');
  const [aiEdits, setAiEdits] = useState<AiEditRecord[]>([]);
  const [commitMsg, setCommitMsg] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [scRatio, setScRatio] = useState(0.46);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const bodyRef = useRef<HTMLDivElement>(null);

  const loadReposAndStatus = useCallback(async () => {
    if (!workspace) return;
    try {
      const repoRes = await apiClient.getGitRepos(workspace);
      setRepos(repoRes.repos);
      const chosen =
        repoRes.repos.find((r) => r.root === activeRepo)?.root ??
        repoRes.repos[0]?.root ??
        workspace;
      setActiveRepo(chosen);
      const st = await apiClient.getGitStatus(workspace, chosen);
      setStatus(st);
    } catch (err: unknown) {
      pushToast(`读取 Git 状态失败：${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }, [workspace, activeRepo, pushToast]);

  const loadAiEdits = useCallback(async () => {
    if (!workspace) return;
    const convId = getConversationId();
    if (!convId) {
      setAiEdits([]);
      return;
    }
    try {
      const res = await apiClient.getSessionAiEdits(workspace, convId);
      setAiEdits(res.edits);
    } catch {
      setAiEdits([]);
    }
  }, [workspace]);

  useEffect(() => {
    void loadReposAndStatus();
    void loadAiEdits();
  }, [workspace, gitRevision, loadReposAndStatus, loadAiEdits]);

  const handleStage = async (paths: string[]) => {
    if (!status) return;
    try {
      const next = await apiClient.gitStage(workspace, status.repoRoot, paths);
      setStatus(next);
      bumpFsRevision();
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : '暂存失败', 'error');
    }
  };

  const handleUnstage = async (paths: string[]) => {
    if (!status) return;
    try {
      const next = await apiClient.gitUnstage(workspace, status.repoRoot, paths);
      setStatus(next);
      bumpFsRevision();
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : '取消暂存失败', 'error');
    }
  };

  const handleDiscard = (paths: string[], label: string) => {
    if (!status) return;
    requestConfirm({
      title: '确认放弃未暂存更改',
      message: `确定放弃「${label}」的未暂存更改吗？（未跟踪的新文件会移入回收站，已跟踪文件将还原到 HEAD）`,
      confirmLabel: '放弃更改',
      danger: true,
      onConfirm: async () => {
        try {
          const res = await apiClient.gitDiscard(workspace, status.repoRoot, paths);
          setStatus(res.status);
          bumpFsRevision();
          pushToast(`已放弃 ${res.discarded.length} 个文件的未暂存更改`, 'success');
        } catch (err: unknown) {
          pushToast(err instanceof Error ? err.message : '放弃更改失败', 'error');
        }
      },
    });
  };

  const handleSuggestMessage = async () => {
    if (!status) return;
    setSuggesting(true);
    try {
      const res = await apiClient.suggestCommitMessage(workspace, status.repoRoot, 'auto');
      setCommitMsg(res.message);
      pushToast(
        res.note || (res.source === 'ai' ? '已由外部 AI 生成提交信息' : '已生成本地结构化提交草稿'),
        res.note ? 'warning' : 'success',
      );
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : '生成提交信息失败', 'error');
    } finally {
      setSuggesting(false);
    }
  };

  const handleCommit = async () => {
    if (!status || !commitMsg.trim() || committing) return;
    if (status.staged.length === 0) {
      pushToast('请先暂存至少一个改动文件再提交', 'warning');
      return;
    }
    setCommitting(true);
    try {
      const res = await apiClient.gitCommit(workspace, status.repoRoot, commitMsg);
      setStatus(res.status);
      setCommitMsg('');
      bumpGitRevision();
      bumpFsRevision();
      pushToast(`提交成功 (${res.hash})`, 'success');
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : '提交失败', 'error');
    } finally {
      setCommitting(false);
    }
  };

  const handleInitRepo = async () => {
    if (!workspace) return;
    try {
      await apiClient.gitInit(workspace);
      bumpGitRevision();
      pushToast('已初始化 Git 仓库', 'success');
    } catch (err: unknown) {
      pushToast(err instanceof Error ? err.message : '初始化仓库失败', 'error');
    }
  };

  const openDiffFor = (entry: GitFileEntry) => {
    if (!status) return;
    openTab({
      id: `diff:${status.repoRoot}:${entry.group}:${entry.path}`,
      kind: 'diff',
      title: `${entry.path.split('/').pop()} (Diff)`,
      path: entry.path,
      repoRoot: status.repoRoot,
      staged: entry.group === 'staged',
    });
  };

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const el = bodyRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const onMove = (ev: MouseEvent) => {
      const ratio = (ev.clientY - rect.top) / Math.max(1, rect.height);
      setScRatio(Math.max(0.22, Math.min(0.76, ratio)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const renderGroup = (
    key: 'merge' | 'staged' | 'changes',
    label: string,
    items: GitFileEntry[],
  ) => {
    if (items.length === 0 && key === 'merge') return null;
    const isCollapsed = Boolean(collapsed[key]);

    return (
      <div key={key}>
        <div
          className={styles.groupHeader}
          onClick={() => setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }))}
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
            <span>{label}</span>
            <span className="bsb-badge">{items.length}</span>
          </span>
          <div style={{ display: 'flex', gap: 2 }} onClick={(e) => e.stopPropagation()}>
            {key === 'changes' && items.length > 0 && (
              <>
                <button
                  className="bsb-icon-btn"
                  title="暂存全部更改"
                  onClick={() => void handleStage([])}
                >
                  <Plus size={12} />
                </button>
                <button
                  className="bsb-icon-btn"
                  title="放弃全部未暂存更改"
                  onClick={() => handleDiscard([], `全部 ${items.length} 个未暂存文件`)}
                >
                  <RotateCcw size={12} />
                </button>
              </>
            )}
            {key === 'staged' && items.length > 0 && (
              <button
                className="bsb-icon-btn"
                title="取消暂存全部"
                onClick={() => void handleUnstage([])}
              >
                <Minus size={12} />
              </button>
            )}
          </div>
        </div>

        {!isCollapsed &&
          items.map((entry) => (
            <div
              key={`${entry.group}-${entry.path}`}
              className={styles.fileRow}
              onClick={() => openDiffFor(entry)}
              title={entry.path}
            >
              <span
                className="bsb-mono"
                style={{
                  width: 14,
                  fontWeight: 700,
                  color:
                    entry.status === 'A' || entry.status === '?'
                      ? 'var(--bsb-git-a)'
                      : entry.status === 'D'
                        ? 'var(--bsb-git-d)'
                        : entry.status === 'U'
                          ? 'var(--bsb-git-u)'
                          : 'var(--bsb-git-m)',
                }}
              >
                {entry.status}
              </span>
              <span className="bsb-truncate" style={{ flex: 1 }}>
                {entry.path}
              </span>

              <span className={styles.fileActions} onClick={(e) => e.stopPropagation()}>
                <button
                  className="bsb-icon-btn"
                  title="打开源码"
                  onClick={() => openFile(entry.path)}
                >
                  <FileCode2 size={12} />
                </button>
                {entry.group === 'changes' && (
                  <>
                    <button
                      className="bsb-icon-btn"
                      title="暂存"
                      onClick={() => void handleStage([entry.path])}
                    >
                      <Plus size={12} />
                    </button>
                    <button
                      className="bsb-icon-btn"
                      title="放弃更改"
                      onClick={() => handleDiscard([entry.path], entry.path)}
                    >
                      <RotateCcw size={12} />
                    </button>
                  </>
                )}
                {entry.group === 'staged' && (
                  <button
                    className="bsb-icon-btn"
                    title="取消暂存"
                    onClick={() => void handleUnstage([entry.path])}
                  >
                    <Minus size={12} />
                  </button>
                )}
              </span>
            </div>
          ))}
      </div>
    );
  };

  if (!workspace) {
    return <div style={{ padding: 20, color: 'var(--bsb-fg-muted)' }}>请先选择工作区目录</div>;
  }

  if (status && !status.isRepo) {
    return (
      <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontSize: 14, fontWeight: 600 }}>当前工作区尚未初始化 Git 仓库</div>
        <div style={{ fontSize: 12, color: 'var(--bsb-fg-muted)' }}>{workspace}</div>
        <div>
          <button className="bsb-btn bsb-btn-primary" onClick={() => void handleInitRepo()}>
            <GitBranch size={13} /> 初始化 Git 仓库 (git init)
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.gitRoot}>
      <div className={styles.gitTopBar}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          <GitBranch size={14} color="var(--bsb-git-a)" />
          {repos.length > 1 ? (
            <select
              className={styles.graphSelect}
              value={activeRepo}
              onChange={(e) => setActiveRepo(e.target.value)}
            >
              {repos.map((r) => (
                <option key={r.root} value={r.root}>
                  {r.relRoot === '.' ? r.name : r.relRoot} ({r.branch})
                </option>
              ))}
            </select>
          ) : (
            <strong style={{ fontSize: 12 }}>{status?.branch || 'Git'}</strong>
          )}
          {status && (status.ahead > 0 || status.behind > 0) && (
            <span className="bsb-badge">
              ↑{status.ahead} ↓{status.behind}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <div className={styles.lensTabs}>
            <button
              className={`${styles.lensBtn} ${lens === 'all' ? styles.lensBtnActive : ''}`}
              onClick={() => setLens('all')}
            >
              全部变更
            </button>
            <button
              className={`${styles.lensBtn} ${lens === 'ai' ? styles.lensBtnActive : ''}`}
              onClick={() => {
                setLens('ai');
                void loadAiEdits();
              }}
            >
              本会话 AI 改动 ({aiEdits.length})
            </button>
          </div>

          <button
            className="bsb-icon-btn"
            title="刷新 Git 状态与提交图谱"
            onClick={() => bumpGitRevision()}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <div ref={bodyRef} className={styles.gitBody}>
        <div className={styles.scPane} style={{ flex: `0 0 ${scRatio * 100}%` }}>
          {lens === 'all' ? (
            <>
              <div className={styles.commitBox}>
                <textarea
                  aria-label="Git 提交信息"
                  className={styles.commitTextarea}
                  placeholder="输入提交信息（Ctrl+Enter 本地提交；推送请使用 Antigravity 原生「审阅」标签或终端）…"
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleCommit();
                    }
                  }}
                />
                <div className={styles.commitActions}>
                  <button
                    className="bsb-btn"
                    disabled={suggesting}
                    onClick={() => void handleSuggestMessage()}
                    title="默认本地零延迟生成草稿；在设置中填入 API Key 后自动升级为 AI 生成"
                  >
                    <Sparkles size={12} color="var(--bsb-primary)" />
                    {suggesting ? '生成中…' : '生成提交信息'}
                  </button>
                  <button
                    className="bsb-btn bsb-btn-primary"
                    disabled={committing || !commitMsg.trim() || (status?.staged.length ?? 0) === 0}
                    onClick={() => void handleCommit()}
                  >
                    <Check size={12} />
                    {committing ? '提交中…' : `本地提交 (${status?.staged.length ?? 0})`}
                  </button>
                </div>
              </div>

              <div className={styles.groupsScroll}>
                {status && (
                  <>
                    {renderGroup('merge', '合并冲突 (Merge)', status.merge)}
                    {renderGroup('staged', '已暂存 (Staged)', status.staged)}
                    {renderGroup('changes', '工作区改动 (Changes)', status.changes)}
                    {status.merge.length === 0 &&
                      status.staged.length === 0 &&
                      status.changes.length === 0 && (
                        <div style={{ padding: 14, textAlign: 'center', fontSize: 12, color: 'var(--bsb-fg-muted)' }}>
                          工作区干净，暂无未提交改动
                        </div>
                      )}
                  </>
                )}
              </div>
            </>
          ) : (
            <div className={styles.groupsScroll}>
              {aiEdits.length === 0 ? (
                <div style={{ padding: 18, textAlign: 'center', fontSize: 12, color: 'var(--bsb-fg-muted)' }}>
                  当前对话尚未检测到 AI 文件写入/编辑记录（通过 hooks.json 实时记录与会话日志自动回填）
                </div>
              ) : (
                aiEdits.map((item) => (
                  <div
                    key={item.path}
                    className={styles.fileRow}
                    onClick={() => openFile(item.path)}
                    title={`${item.toolName} · ${item.timestamp}`}
                  >
                    <FileCode2 size={13} color="var(--bsb-primary)" />
                    <span className="bsb-truncate" style={{ flex: 1 }}>
                      {item.path}
                    </span>
                    <span className="bsb-badge">{item.source === 'hook' ? '实时钩子' : '会话日志'}</span>
                    <span className="bsb-badge">×{item.count}</span>
                    {status && (
                      <button
                        className="bsb-btn"
                        style={{ padding: '1px 6px', fontSize: 11 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          openTab({
                            id: `diff:${status.repoRoot}:changes:${item.path}`,
                            kind: 'diff',
                            title: `${item.path.split('/').pop()} (Diff)`,
                            path: item.path,
                            repoRoot: status.repoRoot,
                            staged: false,
                          });
                        }}
                      >
                        Diff
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        <div className={styles.hDivider} onMouseDown={startResize} title="拖动调整源代码管理与提交图谱高度" />

        {status?.isRepo && (
          <GitGraphSection
            workspace={workspace}
            repoRoot={status.repoRoot}
            revision={gitRevision}
          />
        )}
      </div>
    </div>
  );
}
