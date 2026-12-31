import { lazy, Suspense, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import type { HtmlSandboxSettings } from '../../shared/types.js';
import { apiClient } from '../core/api-client.js';
import type { SelectionRangeInfo } from './CodeMirrorEditor.js';
import styles from './editor.module.css';

const CodeMirrorEditor = lazy(() => import('./CodeMirrorEditor.js'));

interface HtmlSandboxViewerProps {
  workspace: string;
  filePath: string;
  value: string;
  theme: 'dark' | 'light';
  sandboxSettings: HtmlSandboxSettings;
  jumpToLine?: number;
  gitChangedLines?: { added: number[]; modified: number[]; deleted: number[] };
  onChange: (next: string) => void;
  onSave: () => void;
  onSelectionChange: (sel: SelectionRangeInfo | null) => void;
}

export function HtmlSandboxViewer({
  workspace,
  filePath,
  value,
  theme,
  sandboxSettings,
  jumpToLine,
  gitChangedLines,
  onChange,
  onSave,
  onSelectionChange,
}: HtmlSandboxViewerProps) {
  const [mode, setMode] = useState<'preview' | 'source'>('preview');
  const [entryUrl, setEntryUrl] = useState('');
  const [nonce, setNonce] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (mode !== 'preview' || !workspace) return;
    let cancelled = false;
    setError('');
    void apiClient
      .registerHtmlPreview(workspace, filePath)
      .then((res) => {
        if (!cancelled) setEntryUrl(`${res.entryUrl}?_r=${nonce}`);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : '注册预览失败');
      });
    return () => {
      cancelled = true;
    };
  }, [workspace, filePath, mode, nonce]);

  // Always omit allow-same-origin to enforce opaque-origin sandbox isolation
  const tokens: string[] = [];
  if (sandboxSettings.allowScripts) tokens.push('allow-scripts');
  if (sandboxSettings.allowForms) tokens.push('allow-forms');
  if (sandboxSettings.allowPopups) tokens.push('allow-popups');
  const sandboxAttr = tokens.join(' ');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '4px 10px',
          borderBottom: '1px solid var(--bsb-border)',
          background: 'var(--bsb-card)',
          gap: 8,
        }}
      >
        <div className={styles.modeGroup}>
          <button
            className={`${styles.modeBtn} ${mode === 'preview' ? styles.modeBtnActive : ''}`}
            onClick={() => setMode('preview')}
          >
            沙箱预览
          </button>
          <button
            className={`${styles.modeBtn} ${mode === 'source' ? styles.modeBtnActive : ''}`}
            onClick={() => setMode('source')}
          >
            源码编辑
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 11, color: 'var(--bsb-fg-muted)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <ShieldCheck size={13} color="var(--bsb-success)" />
            沙箱隔离（{sandboxSettings.allowScripts ? '允许脚本 · 不透明源' : '严格纯静态'}）
          </span>
          {mode === 'preview' && (
            <button className="bsb-icon-btn" title="刷新 HTML 预览（读取磁盘已保存版本）" onClick={() => setNonce((n) => n + 1)}>
              <RefreshCw size={12} />
            </button>
          )}
        </div>
      </div>

      {mode === 'source' ? (
        <Suspense fallback={<div style={{ padding: 14 }}>加载编辑器…</div>}>
          <CodeMirrorEditor
            filePath={filePath}
            value={value}
            theme={theme}
            jumpToLine={jumpToLine}
            gitChangedLines={gitChangedLines}
            onChange={onChange}
            onSave={onSave}
            onSelectionChange={onSelectionChange}
          />
        </Suspense>
      ) : error ? (
        <div style={{ padding: 16, color: 'var(--bsb-error)' }}>{error}</div>
      ) : (
        <iframe
          key={`${entryUrl}-${sandboxAttr}`}
          title={`HTML 沙箱预览 - ${filePath}`}
          src={entryUrl}
          sandbox={sandboxAttr}
          className={styles.htmlFrame}
        />
      )}
    </div>
  );
}
