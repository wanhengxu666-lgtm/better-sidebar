import { execFileSync, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import type { OpenWithApp } from '../../shared/types.js';

function whichExecutable(cmd: string): string | null {
  try {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(finder, [cmd], {
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    const first = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .find(Boolean);
    return first ?? null;
  } catch {
    return null;
  }
}

export function detectExternalApps(): OpenWithApp[] {
  const apps: OpenWithApp[] = [];

  if (process.platform === 'win32') {
    const vscodePath = whichExecutable('code.cmd') || whichExecutable('code');
    if (vscodePath) {
      apps.push({
        id: 'vscode',
        label: 'VS Code',
        command: vscodePath,
        argsTemplate: ['-g', '{path}:{line}'],
        builtin: true,
        detected: true,
      });
    }

    const wtPath = whichExecutable('wt.exe') || whichExecutable('wt');
    if (wtPath) {
      apps.push({
        id: 'wt',
        label: 'Windows 终端',
        command: wtPath,
        argsTemplate: ['-d', '{dir}'],
        builtin: true,
        detected: true,
      });
    }

    apps.push({
      id: 'explorer',
      label: '资源管理器中显示',
      command: 'explorer.exe',
      argsTemplate: ['/select,{path}'],
      builtin: true,
      detected: true,
    });

    apps.push({
      id: 'system-default',
      label: '系统默认程序',
      command: '__system_default__',
      argsTemplate: ['{path}'],
      builtin: true,
      detected: true,
    });
  } else {
    const vscodePath = whichExecutable('code');
    if (vscodePath) {
      apps.push({
        id: 'vscode',
        label: 'VS Code',
        command: vscodePath,
        argsTemplate: ['-g', '{path}:{line}'],
        builtin: true,
        detected: true,
      });
    }
  }

  return apps;
}

export function launchExternalApp(
  app: OpenWithApp,
  absPath: string,
  line = 1,
): { ok: true; label: string } {
  if (!existsSync(absPath)) {
    throw new Error(`目标不存在：${absPath}`);
  }
  const st = statSync(absPath);
  const targetDir = st.isDirectory() ? absPath : dirname(absPath);

  if (app.command === '__system_default__' && process.platform === 'win32') {
    // Safe Windows ShellExecute via Start-Process passing path through env var
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath $env:BSB_OPEN_TARGET'],
      {
        env: { ...process.env, BSB_OPEN_TARGET: absPath },
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      },
    );
    child.unref();
    return { ok: true, label: app.label };
  }

  const args = (app.argsTemplate ?? ['{path}']).map((arg) =>
    arg
      .replaceAll('{path}', absPath)
      .replaceAll('{dir}', targetDir)
      .replaceAll('{line}', String(Math.max(1, line))),
  );

  // For explorer.exe on directories, open the folder directly instead of /select
  const finalArgs =
    app.id === 'explorer' && st.isDirectory() ? [absPath] : args;

  const isBatchScript =
    process.platform === 'win32' && /\.(cmd|bat)$/i.test(app.command);

  const child = isBatchScript
    ? spawn('cmd.exe', ['/c', app.command, ...finalArgs], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      })
    : spawn(app.command, finalArgs, {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
  child.unref();

  return { ok: true, label: app.label };
}
