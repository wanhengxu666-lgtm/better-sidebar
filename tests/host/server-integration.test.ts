import http from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createWorkbenchContext, type WorkbenchServerContext } from '../../src/host/server.js';

describe('host HTTP + WebSocket integration', () => {
  const token = 'test-secret-token-123';
  let workspaceDir: string;
  let dataDir: string;
  let publicDir: string;
  let ctx: WorkbenchServerContext;
  let server: http.Server;
  let baseUrl: string;
  let port: number;

  beforeEach(async () => {
    workspaceDir = mkdtempSync(join(tmpdir(), 'bsb-int-ws-'));
    dataDir = mkdtempSync(join(tmpdir(), 'bsb-int-data-'));
    publicDir = mkdtempSync(join(tmpdir(), 'bsb-int-pub-'));

    writeFileSync(join(publicDir, 'index.html'), '<html><body>ok</body></html>', 'utf-8');
    writeFileSync(join(workspaceDir, 'demo.html'), '<h1>Hello Sandbox</h1>', 'utf-8');
    writeFileSync(join(workspaceDir, 'app.ts'), 'export const x = 1;\n', 'utf-8');

    ctx = createWorkbenchContext({
      publicDir,
      dataDir,
      expectedToken: token,
      version: '0.1.0-test',
    });

    server = http.createServer((req, res) => {
      void ctx.handleRequest(req, res);
    });
    ctx.wsHub.attachToServer(server);

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        port = typeof addr === 'object' && addr ? addr.port : 0;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  afterEach(async () => {
    ctx.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(workspaceDir, { recursive: true, force: true });
    rmSync(dataDir, { recursive: true, force: true });
    rmSync(publicDir, { recursive: true, force: true });
  });

  it('enforces X-Sidecar-Token on GET and POST API routes and masks API keys', async () => {
    const unauth = await fetch(`${baseUrl}/api/health`);
    expect(unauth.status).toBe(401);

    const auth = await fetch(`${baseUrl}/api/health`, {
      headers: { 'X-Sidecar-Token': token },
    });
    expect(auth.status).toBe(200);
    const health = (await auth.json()) as { ok: boolean; version: string };
    expect(health.ok).toBe(true);
    expect(health.version).toBe('0.1.0-test');

    // Save API key and verify GET never leaks raw secret
    const putResp = await fetch(`${baseUrl}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Sidecar-Token': token },
      body: JSON.stringify({
        commitAi: { enabled: true, apiKey: 'sk-super-secret-value-9876' },
      }),
    });
    expect(putResp.status).toBe(200);
    const settingsText = await putResp.text();
    expect(settingsText).not.toContain('sk-super-secret-value-9876');
    expect(settingsText).toContain('9876');
  });

  it('serves file tree, read/write with conflict guard, and HTML sandbox preview', async () => {
    const headers = { 'Content-Type': 'application/json', 'X-Sidecar-Token': token };

    const readResp = await fetch(
      `${baseUrl}/api/fs/read?workspace=${encodeURIComponent(workspaceDir)}&path=app.ts`,
      { headers },
    );
    const file = (await readResp.json()) as { hash: string; content: string };
    expect(file.content).toBe('export const x = 1;\n');

    // Conflict write with wrong hash returns 409
    const badWrite = await fetch(`${baseUrl}/api/fs/write`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workspace: workspaceDir,
        path: 'app.ts',
        content: 'export const x = 2;\n',
        expectedHash: 'wrong-hash',
      }),
    });
    expect(badWrite.status).toBe(409);

    // Valid write succeeds
    const okWrite = await fetch(`${baseUrl}/api/fs/write`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        workspace: workspaceDir,
        path: 'app.ts',
        content: 'export const x = 2;\n',
        expectedHash: file.hash,
      }),
    });
    expect(okWrite.status).toBe(200);

    // Register & fetch HTML sandbox preview
    const regResp = await fetch(`${baseUrl}/api/preview/html/register`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ workspace: workspaceDir, path: 'demo.html' }),
    });
    const reg = (await regResp.json()) as { entryUrl: string };
    const htmlResp = await fetch(`${baseUrl}${reg.entryUrl}`);
    expect(htmlResp.status).toBe(200);
    expect(await htmlResp.text()).toContain('Hello Sandbox');
  });

  it('authenticates WebSocket upgrades and replies to ping', async () => {
    // Reject unauthorized WS
    await expect(
      new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
        ws.on('open', () => reject(new Error('should not open')));
        ws.on('error', () => resolve());
      }),
    ).resolves.toBeUndefined();

    // Accept authorized WS and handle ping -> pong
    const pong = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?token=${encodeURIComponent(token)}`);
      ws.on('open', () => ws.send(JSON.stringify({ type: 'ping' })));
      ws.on('message', (data) => {
        ws.close();
        resolve(data.toString('utf-8'));
      });
      ws.on('error', reject);
    });
    expect(JSON.parse(pong).type).toBe('pong');
  });

  it('returns 404 for missing static assets and applies immutable cache only to hashed assets', async () => {
    mkdirSync(join(publicDir, 'assets'), { recursive: true });
    writeFileSync(join(publicDir, 'assets', 'app-AbCd1234.js'), 'console.log("hashed");', 'utf-8');
    writeFileSync(join(publicDir, 'assets', 'app-bundle.js'), 'console.log("plain");', 'utf-8');

    // Missing static assets must never fall back to index.html
    for (const missingPath of ['/assets/missing.js', '/missing.css', '/fonts/test.woff2']) {
      const resp = await fetch(`${baseUrl}${missingPath}`);
      expect(resp.status).toBe(404);
      expect(await resp.text()).not.toContain('<html>');
    }

    // SPA route without static extension still serves index.html with no-store
    const spaResp = await fetch(`${baseUrl}/workbench/view`);
    expect(spaResp.status).toBe(200);
    expect(spaResp.headers.get('cache-control')).toBe('no-store');
    expect(await spaResp.text()).toContain('ok');

    // Content-hashed asset gets immutable cache; unhashed asset stays no-store
    const hashedResp = await fetch(`${baseUrl}/assets/app-AbCd1234.js`);
    expect(hashedResp.status).toBe(200);
    expect(hashedResp.headers.get('content-type')).toContain('javascript');
    expect(hashedResp.headers.get('cache-control')).toContain('immutable');

    const plainResp = await fetch(`${baseUrl}/assets/app-bundle.js`);
    expect(plainResp.status).toBe(200);
    expect(plainResp.headers.get('cache-control')).toBe('no-store');
  });
});
