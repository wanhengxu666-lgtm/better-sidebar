import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import type { WsClientMessage, WsServerEvent } from '../shared/types.js';
import { WorkspaceWatcher } from './fs/fs-watch.js';

interface ClientSubscription {
  ws: WebSocket;
  workspace: string;
  dirs: string[];
  conversationId?: string;
}

export class WsHub {
  private wss: WebSocketServer;
  private clients = new Set<ClientSubscription>();
  private watcher: WorkspaceWatcher;
  private expectedToken: string | undefined;

  constructor(expectedToken?: string) {
    this.expectedToken = expectedToken;
    this.wss = new WebSocketServer({ noServer: true });
    this.watcher = new WorkspaceWatcher({
      onFsChanged: (workspace, dirs) => {
        this.broadcastToWorkspace(workspace, {
          type: 'fs:changed',
          workspace,
          dirs,
          ts: Date.now(),
        });
      },
      onGitChanged: (workspace) => {
        this.broadcastToWorkspace(workspace, {
          type: 'git:changed',
          workspace,
          ts: Date.now(),
        });
      },
    });

    this.wss.on('connection', (ws) => {
      const sub: ClientSubscription = { ws, workspace: '', dirs: [] };
      this.clients.add(sub);

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString('utf-8')) as WsClientMessage;
          if (msg.type === 'ping') {
            this.send(ws, { type: 'pong', ts: Date.now() });
          } else if (msg.type === 'subscribe') {
            sub.workspace = msg.workspace || '';
            sub.dirs = Array.isArray(msg.dirs) ? msg.dirs : [];
            sub.conversationId = msg.conversationId;
            if (process.env.BSB_DEBUG === '1') {
              console.log(`[ws] subscribe workspace=${sub.workspace || '(empty)'} dirs=${sub.dirs.length}`);
            }
            if (sub.workspace) {
              this.refreshWatchesForWorkspace(sub.workspace);
            }
          }
        } catch {
          // ignore malformed messages
        }
      });

      ws.on('close', () => {
        const wsPath = sub.workspace;
        this.clients.delete(sub);
        if (wsPath) this.refreshWatchesForWorkspace(wsPath);
      });
    });
  }

  attachToServer(server: HttpServer): void {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }
      if (this.expectedToken) {
        const provided = req.headers['x-sidecar-token'] || url.searchParams.get('token');
        if (provided !== this.expectedToken) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          socket.destroy();
          return;
        }
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit('connection', ws, req);
      });
    });
  }

  broadcastToWorkspace(workspace: string, event: WsServerEvent): void {
    const targetLower = workspace.toLowerCase();
    let sent = 0;
    for (const sub of this.clients) {
      if (sub.workspace.toLowerCase() === targetLower && sub.ws.readyState === WebSocket.OPEN) {
        this.send(sub.ws, event);
        sent++;
      }
    }
    if (process.env.BSB_DEBUG === '1') {
      console.log(`[ws] broadcast type=${event.type} recipients=${sent}`);
    }
  }

  private refreshWatchesForWorkspace(workspace: string): void {
    const targetLower = workspace.toLowerCase();
    const mergedDirs = new Set<string>();
    let hasSubscriber = false;
    for (const sub of this.clients) {
      if (sub.workspace.toLowerCase() === targetLower) {
        hasSubscriber = true;
        for (const d of sub.dirs) mergedDirs.add(d);
      }
    }
    if (hasSubscriber) {
      this.watcher.syncWatch(workspace, [...mergedDirs]);
    }
  }

  private send(ws: WebSocket, event: WsServerEvent): void {
    try {
      ws.send(JSON.stringify(event));
    } catch {
      // ignore closed socket
    }
  }

  close(): void {
    this.watcher.closeAll();
    this.wss.close();
  }
}
