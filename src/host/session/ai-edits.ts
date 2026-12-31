import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { AiEditRecord, AiEditsResponse } from '../../shared/types.js';
import { toPosixPath } from '../../shared/path-utils.js';
import { resolveAntigravityBrainDir } from '../config.js';
import { extractEditedFilePath, FILE_WRITE_TOOLS } from './tool-edit-rules.js';

interface HookLogEntry {
  sessionId: string;
  cwd?: string;
  path: string;
  toolName: string;
  timestamp: string;
}

function normalizeToWorkspace(
  rawPath: string,
  workspaceRoot: string,
  cwdFallback?: string,
): { relPath: string; absPath: string } | null {
  const canonicalWs = resolve(workspaceRoot);
  const abs = isAbsolute(rawPath)
    ? resolve(rawPath)
    : cwdFallback
      ? resolve(cwdFallback, rawPath)
      : resolve(canonicalWs, rawPath);

  const rel = relative(canonicalWs, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) return null;
  const posix = toPosixPath(rel);
  if (!posix) return null;
  return { relPath: posix, absPath: abs };
}

export function parseTranscriptAiEdits(
  transcriptPath: string,
  workspaceRoot: string,
): Array<{ path: string; absPath: string; toolName: string; timestamp: string }> {
  if (!existsSync(transcriptPath)) return [];
  const results: Array<{ path: string; absPath: string; toolName: string; timestamp: string }> = [];

  let content: string;
  try {
    content = readFileSync(transcriptPath, 'utf-8');
  } catch {
    return results;
  }

  for (const line of content.split(/\r?\n/)) {
    if (!line.trim()) continue;
    // Quick substring filter before JSON.parse to stay fast on large transcripts
    if (
      !line.includes('write_file') &&
      !line.includes('edit_file') &&
      !line.includes('replace_file_content') &&
      !line.includes('write_to_file')
    ) {
      continue;
    }
    try {
      const obj = JSON.parse(line) as Record<string, unknown>;
      const timestamp =
        typeof obj.timestamp === 'string'
          ? obj.timestamp
          : new Date().toISOString();
      collectToolCalls(obj, (toolName, args) => {
        if (!FILE_WRITE_TOOLS.has(toolName)) return;
        const rawPath = extractEditedFilePath(args);
        if (!rawPath) return;
        const norm = normalizeToWorkspace(rawPath, workspaceRoot);
        if (!norm) return;
        results.push({
          path: norm.relPath,
          absPath: norm.absPath,
          toolName,
          timestamp,
        });
      });
    } catch {
      // skip truncated or non-JSON lines
    }
  }

  return results;
}

function collectToolCalls(
  node: unknown,
  onCall: (name: string, args: unknown) => void,
  depth = 0,
): void {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) {
    for (const item of node) collectToolCalls(item, onCall, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  const name =
    typeof obj.name === 'string'
      ? obj.name
      : typeof obj.tool_name === 'string'
        ? obj.tool_name
        : typeof obj.toolName === 'string'
          ? obj.toolName
          : null;
  if (name && FILE_WRITE_TOOLS.has(name)) {
    const args = obj.args ?? obj.arguments ?? obj.tool_input ?? obj.input ?? obj.parameters;
    if (typeof args === 'string') {
      try {
        onCall(name, JSON.parse(args));
      } catch {
        // ignore unparseable string args
      }
    } else if (args && typeof args === 'object') {
      onCall(name, args);
    }
  }
  for (const val of Object.values(obj)) {
    if (val && typeof val === 'object') {
      collectToolCalls(val, onCall, depth + 1);
    }
  }
}

export function getSessionAiEdits(options: {
  aiEditsDir: string;
  conversationId: string;
  workspaceRoot: string;
  brainDir?: string;
}): AiEditsResponse {
  const { aiEditsDir, conversationId, workspaceRoot } = options;
  if (!conversationId || !workspaceRoot) {
    return { conversationId, workspace: workspaceRoot, edits: [] };
  }

  const safeId = conversationId.replace(/[^a-zA-Z0-9_-]/g, '');
  const map = new Map<string, AiEditRecord>();

  const recordEdit = (
    relPath: string,
    absPath: string,
    toolName: string,
    timestamp: string,
    source: 'hook' | 'transcript',
  ) => {
    const prev = map.get(relPath);
    if (!prev) {
      map.set(relPath, {
        path: relPath,
        absPath,
        toolName,
        timestamp,
        source,
        count: 1,
      });
    } else {
      prev.count += 1;
      if (timestamp > prev.timestamp) {
        prev.timestamp = timestamp;
        prev.toolName = toolName;
      }
      if (source === 'hook') prev.source = 'hook';
    }
  };

  // 1. Primary source: real-time hooks.json PostToolUse JSONL log
  const hookLogPath = join(aiEditsDir, `${safeId}.jsonl`);
  if (existsSync(hookLogPath)) {
    try {
      const lines = readFileSync(hookLogPath, 'utf-8').split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const entry = JSON.parse(line) as HookLogEntry;
          const norm = normalizeToWorkspace(entry.path, workspaceRoot, entry.cwd);
          if (!norm) continue;
          recordEdit(norm.relPath, norm.absPath, entry.toolName, entry.timestamp, 'hook');
        } catch {
          // ignore malformed line
        }
      }
    } catch {
      // ignore read failure
    }
  }

  // 2. Fallback/backfill source: Antigravity local transcript.jsonl
  const brainDir = options.brainDir ?? resolveAntigravityBrainDir();
  const transcriptPath = join(brainDir, safeId, '.system_generated', 'logs', 'transcript.jsonl');
  const transcriptEdits = parseTranscriptAiEdits(transcriptPath, workspaceRoot);
  for (const item of transcriptEdits) {
    if (!map.has(item.path)) {
      recordEdit(item.path, item.absPath, item.toolName, item.timestamp, 'transcript');
    }
  }

  const edits = [...map.values()].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return {
    conversationId,
    workspace: workspaceRoot,
    edits,
  };
}
