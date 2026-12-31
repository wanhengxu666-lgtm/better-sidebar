import { getBaseName, getExtension, toPosixPath } from './path-utils.js';

export const SUGGEST_DIFF_LIMIT = 12_000;

export interface CommitFileSummary {
  path: string;
  status: string;
}

export function truncateDiff(diff: string): string {
  if (diff.length <= SUGGEST_DIFF_LIMIT) return diff;
  return `${diff.slice(0, SUGGEST_DIFF_LIMIT)}\n...(diff 已截断)`;
}

export function cleanCommitSuggestion(text: string): string {
  const withoutFence = text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('```'))
    .join('\n');
  return withoutFence
    .replace(/\r/g, '')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

export function buildAiCommitPrompt(files: readonly string[], diff: string): {
  system: string;
  user: string;
} {
  return {
    system:
      '你是 Git 提交信息生成助手。根据给定的改动文件清单与差异，生成一行 Conventional Commits 风格的中文提交信息（前缀：feat/fix/refactor/chore/docs/test/perf/style，必要时附简短正文）。只输出提交信息本身，不要加代码块或多余解释。',
    user: `改动的文件：\n${files.join('\n')}\n\n差异：\n${truncateDiff(diff)}`,
  };
}

/**
 * Zero-config local Conventional Commits draft generator.
 * Deterministic, instant, and produces clean Chinese messages.
 */
export function generateLocalCommitDraft(files: readonly CommitFileSummary[]): string {
  if (files.length === 0) {
    return 'chore: 更新工作区变更';
  }

  const normalized = files.map((f) => ({
    path: toPosixPath(f.path),
    status: f.status.toUpperCase(),
  }));

  const isDoc = (p: string) =>
    getExtension(p) === '.md' || p.startsWith('docs/') || /^readme/i.test(getBaseName(p));
  const isTest = (p: string) =>
    p.startsWith('tests/') ||
    p.startsWith('test/') ||
    /\.(test|spec)\.[cm]?[jt]sx?$/i.test(p);
  const isStyle = (p: string) => /\.(css|scss|less)$/i.test(p);
  const isConfig = (p: string) =>
    /^(package\.json|package-lock\.json|tsconfig.*\.json|vite\.config\..*|vitest\.config\..*|\.gitignore|plugin\.json|sidecar\.json|hooks\.json)$/i.test(
      getBaseName(p),
    );

  let type = 'chore';
  if (normalized.every((f) => isDoc(f.path))) {
    type = 'docs';
  } else if (normalized.every((f) => isTest(f.path))) {
    type = 'test';
  } else if (normalized.every((f) => isStyle(f.path))) {
    type = 'style';
  } else if (normalized.every((f) => isConfig(f.path))) {
    type = 'chore';
  } else if (normalized.some((f) => f.status === 'A' || f.status === '?')) {
    type = 'feat';
  } else if (normalized.some((f) => f.status === 'D')) {
    type = 'refactor';
  } else {
    type = 'fix';
  }

  // Derive concise scope from common meaningful folder segment
  const scopes = new Set<string>();
  for (const f of normalized) {
    const parts = f.path.split('/').filter(Boolean);
    if (parts.length >= 3 && parts[0] === 'src') {
      scopes.add(parts[2] === 'index.ts' || parts[2].includes('.') ? parts[1] : parts[2]);
    } else if (parts.length >= 2) {
      scopes.add(parts[0]);
    }
  }
  const scope = scopes.size === 1 ? [...scopes][0].replace(/[^a-zA-Z0-9_-]/g, '') : '';
  const prefix = scope ? `${type}(${scope})` : type;

  if (normalized.length === 1) {
    const single = normalized[0];
    const name = getBaseName(single.path);
    const verb =
      single.status === 'A' || single.status === '?'
        ? '新增'
        : single.status === 'D'
          ? '移除'
          : single.status === 'R'
            ? '重命名'
            : '更新';
    return `${prefix}: ${verb} ${name}`;
  }

  const added = normalized.filter((f) => f.status === 'A' || f.status === '?').length;
  const deleted = normalized.filter((f) => f.status === 'D').length;
  const modified = normalized.length - added - deleted;

  const summaryParts: string[] = [];
  if (added > 0) summaryParts.push(`新增 ${added} 个`);
  if (modified > 0) summaryParts.push(`修改 ${modified} 个`);
  if (deleted > 0) summaryParts.push(`删除 ${deleted} 个`);

  const sampleNames = normalized
    .slice(0, 2)
    .map((f) => getBaseName(f.path))
    .join('、');
  const suffix = normalized.length > 2 ? ` 等文件` : `（${sampleNames}）`;

  return `${prefix}: ${summaryParts.join('、')}${suffix}`;
}
