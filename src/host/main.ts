import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorkbenchContext, resolvePublicDir } from './server.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = resolvePublicDir(__dirname);

async function startStandalone(): Promise<void> {
  const port = Number.parseInt(process.env.BSB_PORT ?? '18765', 10);
  const token = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN;
  const ctx = createWorkbenchContext({ publicDir, expectedToken: token });

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/preload.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
      res.end('// standalone dev stub\nwindow.sidecar = window.sidecar || null;\n');
      return;
    }
    void ctx.handleRequest(req, res);
  });

  ctx.wsHub.attachToServer(server);
  server.listen(port, '127.0.0.1', () => {
    console.log(`[better-sidebar] standalone server listening on http://127.0.0.1:${port}`);
  });

  const shutdown = () => {
    ctx.close();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

async function startSidecar(): Promise<void> {
  const { SidecarApp } = await import('sidecar_sdk');
  const expectedToken = process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN;
  const ctx = createWorkbenchContext({ publicDir, expectedToken });
  const app = new SidecarApp();

  // Capture SidecarApp's native request listeners (/preload.js and /_sidecar/*)
  // using the verified deep-review sidecar interception pattern.
  type ReqListener = (req: IncomingMessage, res: ServerResponse) => void;
  let sdkListeners: ReqListener[] = [];

  const origListen = http.Server.prototype.listen;
  http.Server.prototype.listen = function (this: http.Server, ...args: unknown[]) {
    http.Server.prototype.listen = origListen;
    sdkListeners = this.listeners('request') as ReqListener[];
    this.removeAllListeners('request');
    this.on('request', (req: IncomingMessage, res: ServerResponse) => {
      void (async () => {
        const handled = await ctx.handleRequest(req, res);
        if (!handled) {
          for (const listener of sdkListeners) {
            listener(req, res);
          }
        }
      })();
    });
    ctx.wsHub.attachToServer(this);
    return (origListen as (...a: unknown[]) => http.Server).apply(this, args);
  } as typeof http.Server.prototype.listen;

  try {
    await app.run();
  } catch (err) {
    http.Server.prototype.listen = origListen;
    throw err;
  }

  const shutdown = () => {
    ctx.close();
    void app.close().finally(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isStandalone =
  process.env.BSB_STANDALONE === '1' || !process.env.ANTIGRAVITY_SIDECAR_WEB_PORT;

(isStandalone ? startStandalone() : startSidecar()).catch((err) => {
  console.error('[better-sidebar] fatal startup error:', err);
  process.exit(1);
});
