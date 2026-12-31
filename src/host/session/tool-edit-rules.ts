import { join } from 'node:path';
import { resolvePluginDataDir } from '../config.js';

/**
 * Single source of truth for agent tools that create or modify workspace files.
 * Shared by both the PostToolUse hook script and the transcript backfill reader.
 */
export const FILE_WRITE_TOOLS: ReadonlySet<string> = new Set([
  'write_file',
  'edit_file',
  'write_to_file',
  'replace_file_content',
  'multi_replace_file_content',
  'create_file',
  'str_replace_editor',
]);

const PATH_INPUT_KEYS = [
  'Path',
  'path',
  'TargetFile',
  'target_file',
  'file_path',
  'filePath',
  'AbsolutePath',
] as const;

export function extractEditedFilePath(toolInput: unknown): string | null {
  if (!toolInput || typeof toolInput !== 'object') return null;
  const obj = toolInput as Record<string, unknown>;
  for (const key of PATH_INPUT_KEYS) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
  }
  return null;
}

export function resolveAiEditsDir(overrideDataDir?: string): string {
  return join(resolvePluginDataDir(overrideDataDir), 'ai-edits');
}
