/**
 * Antigravity Agent Plugins 1.1.0 PostToolUse Hook script.
 * Records workspace files written/edited by the agent into PLUGIN_DATA/ai-edits/<session_id>.jsonl.
 * Must always exit 0 with empty stdout (no-opinion) so it never interferes with agent execution.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  extractEditedFilePath,
  FILE_WRITE_TOOLS,
  resolveAiEditsDir,
} from '../session/tool-edit-rules.js';

async function main(): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf-8').trim();
  if (!raw) return;

  const payload = JSON.parse(raw) as {
    session_id?: string;
    cwd?: string;
    tool_name?: string;
    tool_input?: unknown;
  };

  if (!payload.session_id || !payload.tool_name || !FILE_WRITE_TOOLS.has(payload.tool_name)) {
    return;
  }

  const targetPath = extractEditedFilePath(payload.tool_input);
  if (!targetPath) return;

  const aiEditsDir = resolveAiEditsDir();
  mkdirSync(aiEditsDir, { recursive: true });

  const safeId = payload.session_id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeId) return;

  const record = {
    sessionId: safeId,
    cwd: payload.cwd ?? '',
    path: targetPath,
    toolName: payload.tool_name,
    timestamp: new Date().toISOString(),
  };

  appendFileSync(join(aiEditsDir, `${safeId}.jsonl`), JSON.stringify(record) + '\n', 'utf-8');
}

main().catch(() => {
  // Always fail open
});
