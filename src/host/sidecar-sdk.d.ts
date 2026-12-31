declare module 'sidecar_sdk' {
  import type { Server } from 'node:http';

  export class Response {
    body: string | Buffer | Uint8Array;
    contentType: string;
    status: number;
    headers?: Record<string, string>;
    constructor(
      body: string | Buffer | Uint8Array,
      options?: { contentType?: string; status?: number; headers?: Record<string, string> },
    );
  }

  export class SidecarApp {
    readonly config: { projectId?: string; conversationId?: string };
    page(path: string, handler: () => string | Response | Promise<string | Response>): void;
    api(
      path: string,
      handler: (data: Record<string, unknown>) => unknown,
      method?: string,
    ): void;
    run(): Promise<Server>;
    close(): Promise<void>;
  }
}
