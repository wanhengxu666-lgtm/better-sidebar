import { lazy, Suspense } from 'react';
import { Archive } from 'lucide-react';
import { apiClient } from '../core/api-client.js';
import { openInNativeFileTab } from '../core/host-bridge.js';
import { workbenchRegistry } from '../core/registry.js';
import { HtmlSandboxViewer } from './HtmlSandboxViewer.js';
import { JsonlViewer } from './JsonlViewer.js';
import { LargeFileViewer } from './LargeFileViewer.js';
import { MarkdownViewer } from './MarkdownViewer.js';

const CodeMirrorEditor = lazy(() => import('./CodeMirrorEditor.js'));

let viewersRegistered = false;

export function registerBuiltinFileViewers(): void {
  if (viewersRegistered) return;
  viewersRegistered = true;

  workbenchRegistry.registerFileViewer({
    id: 'builtin:binary',
    title: '二进制文件摘要',
    priority: 100,
    matches: (file) => file.isBinary,
    render: ({ workspace, file }) => (
      <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <strong>{file.name}</strong> 是二进制文件（{(file.size / 1024).toFixed(1)} KiB），不支持文本编辑。
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            className="bsb-btn bsb-btn-primary"
            onClick={() => {
              if (!openInNativeFileTab(file.absPath)) {
                void apiClient.openExternal(workspace, file.path, 'system-default');
              }
            }}
          >
            用原生预览 / 默认程序打开
          </button>
          <button
            className="bsb-btn"
            onClick={() => void apiClient.downloadZip(workspace, [file.path])}
          >
            <Archive size={13} /> 打包下载 Zip
          </button>
        </div>
      </div>
    ),
  });

  workbenchRegistry.registerFileViewer({
    id: 'builtin:large-file',
    title: '大文件分页预览',
    priority: 90,
    matches: (file) => !file.isBinary && file.tooLarge,
    render: ({ workspace, file }) => (
      <LargeFileViewer workspace={workspace} filePath={file.path} totalSize={file.size} />
    ),
  });

  workbenchRegistry.registerFileViewer({
    id: 'builtin:markdown',
    title: 'Markdown 三模式预览与编辑',
    priority: 50,
    matches: (file) => !file.isBinary && !file.tooLarge && file.viewerHint === 'markdown',
    render: ({
      file,
      draft,
      theme,
      settings,
      tab,
      onChange,
      onSave,
      onSelectionChange,
      onMarkdownFontSizesChange,
    }) => (
      <MarkdownViewer
        filePath={file.path}
        value={draft}
        theme={theme}
        defaultMode={settings?.markdown.defaultMode ?? 'split'}
        editorFontSize={settings?.markdown.editorFontSize ?? 13}
        previewFontSize={settings?.markdown.previewFontSize ?? 14}
        jumpToLine={tab.line}
        gitChangedLines={file.gitChangedLines}
        onChange={onChange}
        onSave={onSave}
        onSelectionChange={onSelectionChange}
        onFontSizesChange={onMarkdownFontSizesChange}
      />
    ),
  });

  workbenchRegistry.registerFileViewer({
    id: 'builtin:html',
    title: 'HTML 沙箱预览',
    priority: 50,
    matches: (file) => !file.isBinary && !file.tooLarge && file.viewerHint === 'html',
    render: ({ workspace, file, draft, theme, settings, tab, onChange, onSave, onSelectionChange }) => (
      <HtmlSandboxViewer
        workspace={workspace}
        filePath={file.path}
        value={draft}
        theme={theme}
        sandboxSettings={
          settings?.htmlSandbox ?? { allowScripts: true, allowForms: false, allowPopups: false }
        }
        jumpToLine={tab.line}
        gitChangedLines={file.gitChangedLines}
        onChange={onChange}
        onSave={onSave}
        onSelectionChange={onSelectionChange}
      />
    ),
  });

  workbenchRegistry.registerFileViewer({
    id: 'builtin:jsonl',
    title: 'JSONL 结构化卡片',
    priority: 50,
    matches: (file) => !file.isBinary && !file.tooLarge && file.viewerHint === 'jsonl',
    render: ({ file, draft, theme, tab, onChange, onSave, onSelectionChange }) => (
      <JsonlViewer
        filePath={file.path}
        value={draft}
        theme={theme}
        jumpToLine={tab.line}
        gitChangedLines={file.gitChangedLines}
        onChange={onChange}
        onSave={onSave}
        onSelectionChange={onSelectionChange}
      />
    ),
  });

  workbenchRegistry.registerFileViewer({
    id: 'builtin:codemirror',
    title: 'CodeMirror 6 代码编辑器',
    priority: 0,
    matches: (file) => !file.isBinary && !file.tooLarge,
    render: ({ file, draft, theme, tab, onChange, onSave, onSelectionChange }) => (
      <Suspense fallback={<div style={{ padding: 14 }}>加载 CodeMirror 6 编辑器…</div>}>
        <CodeMirrorEditor
          filePath={file.path}
          value={draft}
          theme={theme}
          jumpToLine={tab.line}
          gitChangedLines={file.gitChangedLines}
          onChange={onChange}
          onSave={onSave}
          onSelectionChange={onSelectionChange}
        />
      </Suspense>
    ),
  });
}
