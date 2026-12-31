export type FileTreeMode = 'merged' | 'split';
export type MarkdownViewMode = 'source' | 'preview' | 'split';
export type GitStatusCode = 'M' | 'A' | 'D' | 'R' | 'C' | 'U' | '?' | '!' | '';

export interface OpenWithApp {
  id: string;
  label: string;
  command: string;
  argsTemplate: string[]; // supports {path}, {dir}, {line}
  builtin?: boolean;
  detected?: boolean;
}

export interface HtmlSandboxSettings {
  allowScripts: boolean;
  allowForms: boolean;
  allowPopups: boolean;
}

export interface MarkdownSettings {
  defaultMode: MarkdownViewMode;
  editorFontSize: number;
  previewFontSize: number;
}

export interface CommitAiPublicSettings {
  enabled: boolean;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  apiKeyHint: string;
}

export interface CommitAiUpdateSettings {
  enabled?: boolean;
  baseUrl?: string;
  model?: string;
  apiKey?: string; // empty string clears, undefined preserves
}

export interface BetterSidebarSettings {
  fileTreeMode: FileTreeMode;
  showHiddenAndIgnored: boolean;
  excludeGlobs: string[];
  largeFileThresholdBytes: number;
  allowOutsideWorkspace: boolean;
  allowedExtraDirs: string[];
  htmlSandbox: HtmlSandboxSettings;
  markdown: MarkdownSettings;
  openWithApps: OpenWithApp[];
  enabledTabs: Record<string, boolean>;
  startPageCards: string[];
  commitAi: CommitAiPublicSettings;
}

export interface BetterSidebarSettingsPatch
  extends Partial<Omit<BetterSidebarSettings, 'commitAi' | 'htmlSandbox' | 'markdown'>> {
  htmlSandbox?: Partial<HtmlSandboxSettings>;
  markdown?: Partial<MarkdownSettings>;
  commitAi?: CommitAiUpdateSettings;
}

export type TabKind =
  | 'start'
  | 'explorer'
  | 'file'
  | 'git'
  | 'diff'
  | 'commit-diff'
  | 'search'
  | 'settings'
  | string;

export interface TabItem {
  id: string;
  kind: TabKind;
  title: string;
  path?: string;
  line?: number;
  repoRoot?: string;
  staged?: boolean;
  commitHash?: string;
  dirty?: boolean;
  meta?: Record<string, unknown>;
}

export interface PaneLeaf {
  type: 'leaf';
  id: string;
  tabs: TabItem[];
  activeTabId: string | null;
}

export interface PaneSplit {
  type: 'split';
  id: string;
  direction: 'horizontal' | 'vertical';
  ratio: number; // 0.15..0.85
  first: PaneNode;
  second: PaneNode;
}

export type PaneNode = PaneLeaf | PaneSplit;

export interface WorkspaceState {
  workspace: string;
  updatedAt: number;
  rootPane: PaneNode;
  activePaneId: string;
  expandedDirs: string[];
  recentFiles: string[];
  mergedTreeOpen: boolean;
  mergedTreeWidth: number;
}

export interface FileTreeNode {
  name: string;
  path: string; // normalized relative path using '/'
  absPath: string;
  isDir: boolean;
  size: number;
  mtimeMs: number;
  gitStatus: GitStatusCode;
  ignored: boolean;
  hidden: boolean;
  hasChildren?: boolean;
}

export interface FileTreeResponse {
  workspace: string;
  dir: string;
  entries: FileTreeNode[];
  etag: string;
}

export type FileViewerHint = 'markdown' | 'html' | 'jsonl' | 'code' | 'binary';

export interface FileReadResult {
  path: string;
  absPath: string;
  name: string;
  size: number;
  mtimeMs: number;
  hash: string;
  eol: '\r\n' | '\n';
  hasBom: boolean;
  isBinary: boolean;
  tooLarge: boolean;
  viewerHint: FileViewerHint;
  totalLines?: number;
  content?: string;
  gitChangedLines?: { added: number[]; modified: number[]; deleted: number[] };
}

export interface FilePageResult {
  path: string;
  size: number;
  mtimeMs: number;
  offset: number;
  length: number;
  nextOffset: number | null;
  prevOffset: number | null;
  hasMore: boolean;
  startLine: number;
  content: string;
}

export interface FileWriteResult {
  ok: true;
  path: string;
  size: number;
  mtimeMs: number;
  hash: string;
}

export interface SearchFileResult {
  path: string;
  absPath: string;
  name: string;
  dir: string;
}

export interface SearchTextMatch {
  path: string;
  line: number;
  column: number;
  preview: string;
  matchText: string;
}

export interface SearchTextResponse {
  query: string;
  engine: 'git-grep' | 'node';
  truncated: boolean;
  matches: SearchTextMatch[];
}

export interface GitRepoInfo {
  root: string;
  relRoot: string;
  name: string;
  branch: string;
  headShort: string;
  dirtyCount: number;
}

export interface GitFileEntry {
  path: string; // repo-relative posix path
  absPath: string;
  origPath?: string;
  indexStatus: GitStatusCode;
  worktreeStatus: GitStatusCode;
  status: GitStatusCode;
  group: 'merge' | 'staged' | 'changes';
  insertions?: number;
  deletions?: number;
}

export interface GitStatusResponse {
  isRepo: boolean;
  repoRoot: string;
  branch: string;
  headHash: string;
  headShort: string;
  ahead: number;
  behind: number;
  merge: GitFileEntry[];
  staged: GitFileEntry[];
  changes: GitFileEntry[];
  etag: string;
}

export interface GitDiffLine {
  type: 'context' | 'add' | 'del' | 'hunk' | 'meta';
  oldLine: number | null;
  newLine: number | null;
  content: string;
}

export interface GitDiffFile {
  path: string;
  oldPath?: string;
  status: string;
  isBinary: boolean;
  additions: number;
  deletions: number;
  lines: GitDiffLine[];
}

export interface GitRefBadge {
  name: string;
  type: 'head' | 'local' | 'remote' | 'tag';
}

export interface GitCommitNode {
  hash: string;
  shortHash: string;
  parents: string[];
  subject: string;
  body: string;
  authorName: string;
  authorEmail: string;
  authorDate: string; // ISO
  refs: GitRefBadge[];
  lane: number;
  colorIndex: number;
  edges: Array<{
    fromLane: number;
    toLane: number;
    colorIndex: number;
    type: 'straight' | 'merge' | 'branch';
  }>;
}

export interface GitGraphResponse {
  repoRoot: string;
  commits: GitCommitNode[];
  branches: string[];
  authors: string[];
  hasMore: boolean;
  nextSkip: number;
}

export interface GitCommitDetail {
  hash: string;
  shortHash: string;
  subject: string;
  body: string;
  authorName: string;
  authorEmail: string;
  authorDate: string;
  parents: string[];
  files: Array<{
    path: string;
    oldPath?: string;
    status: string;
    additions: number;
    deletions: number;
  }>;
}

export interface AiEditRecord {
  path: string;
  absPath: string;
  toolName: string;
  timestamp: string;
  source: 'hook' | 'transcript';
  count: number;
}

export interface AiEditsResponse {
  conversationId: string;
  workspace: string;
  edits: AiEditRecord[];
}

export interface HealthResponse {
  ok: true;
  version: string;
  platform: string;
  dataDir: string;
  detectedApps: OpenWithApp[];
  recentWorkspaces: string[];
  activeConversationId: string | null;
}

export type WsServerEvent =
  | { type: 'fs:changed'; workspace: string; dirs: string[]; ts: number }
  | { type: 'git:changed'; workspace: string; ts: number }
  | { type: 'ai-edits:changed'; conversationId: string; ts: number }
  | { type: 'pong'; ts: number };

export type WsClientMessage =
  | { type: 'subscribe'; workspace: string; dirs: string[]; conversationId?: string }
  | { type: 'ping' };
