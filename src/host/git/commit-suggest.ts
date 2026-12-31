import {
  buildAiCommitPrompt,
  cleanCommitSuggestion,
  generateLocalCommitDraft,
} from '../../shared/commit-message.js';
import type { ConfigStore } from '../config.js';
import { runGit } from './git-cli.js';
import { getGitStatus } from './git-status.js';

export interface CommitSuggestResult {
  message: string;
  source: 'ai' | 'local';
  note?: string;
}

export async function suggestCommitMessage(
  repoRoot: string,
  configStore: ConfigStore,
  mode: 'auto' | 'local' | 'ai' = 'auto',
): Promise<CommitSuggestResult> {
  const status = await getGitStatus(repoRoot);
  if (!status.isRepo) {
    throw new Error('当前目录不是 Git 仓库');
  }

  const targetFiles = status.staged.length > 0 ? status.staged : status.changes;
  if (targetFiles.length === 0) {
    throw new Error('没有可提交的改动文件');
  }

  const stored = configStore.getStoredSettings();
  const canUseAi =
    mode !== 'local' &&
    stored.commitAi.enabled &&
    Boolean(stored.commitAi.apiKey.trim()) &&
    Boolean(stored.commitAi.baseUrl.trim()) &&
    Boolean(stored.commitAi.model.trim());

  if (canUseAi) {
    try {
      const diffArgs: ['diff', ...string[]] =
        status.staged.length > 0
          ? ['diff', '--cached', '--unified=2']
          : ['diff', '--unified=2'];
      const diffRes = await runGit(repoRoot, diffArgs, { allowNonZero: true });
      const prompt = buildAiCommitPrompt(
        targetFiles.map((f) => `${f.status} ${f.path}`),
        diffRes.stdout,
      );

      const endpoint = `${stored.commitAi.baseUrl.replace(/\/+$/, '')}/chat/completions`;
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${stored.commitAi.apiKey.trim()}`,
        },
        body: JSON.stringify({
          model: stored.commitAi.model.trim(),
          temperature: 0.2,
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
        }),
        signal: AbortSignal.timeout(25_000),
      });

      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const rawText = data.choices?.[0]?.message?.content ?? '';
      const cleaned = cleanCommitSuggestion(rawText);
      if (cleaned) {
        return { message: cleaned, source: 'ai' };
      }
      throw new Error('模型返回内容为空');
    } catch (err: unknown) {
      if (mode === 'ai') {
        throw new Error(`外部 AI 生成失败：${err instanceof Error ? err.message : String(err)}`);
      }
      const fallback = generateLocalCommitDraft(targetFiles);
      return {
        message: fallback,
        source: 'local',
        note: `外部 AI 请求失败（${err instanceof Error ? err.message : '未知错误'}），已自动回退本地草稿`,
      };
    }
  }

  return {
    message: generateLocalCommitDraft(targetFiles),
    source: 'local',
  };
}
