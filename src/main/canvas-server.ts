import { ChildProcess, spawn } from 'node:child_process';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { existsSync } from 'node:fs';
import { app } from 'electron';

export interface CanvasServerState {
  port: number;
  authToken: string;
  status: 'starting' | 'ready' | 'error' | 'stopped';
}

let child: ChildProcess | null = null;
let state: CanvasServerState = {
  port: 0,
  authToken: '',
  status: 'stopped'
};

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to resolve free port'));
        return;
      }
      const port = addr.port;
      server.close(() => resolve(port));
    });
    server.on('error', reject);
  });
}

async function healthcheck(port: number, token: string, retries = 30): Promise<void> {
  for (let i = 0; i < retries; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Canvas server healthcheck timed out');
}

export async function startCanvasServer(): Promise<CanvasServerState> {
  if (state.status === 'ready') return state;

  const projectRoot = app.getAppPath();
  const canvasRoot = path.join(projectRoot, 'excalix/canvas-server');
  const serverEntrypoint = path.join(canvasRoot, 'dist/server.js');

  if (!existsSync(serverEntrypoint)) {
    throw new Error('Canvas server is not built. Run: cd excalix/canvas-server && npm run build');
  }

  const port = await findFreePort();
  const authToken = crypto.randomUUID();
  state = { port, authToken, status: 'starting' };

  child = spawn(process.execPath, [serverEntrypoint], {
    cwd: canvasRoot,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      CANVAS_AUTH_TOKEN: authToken
    },
    stdio: 'pipe'
  });

  child.on('exit', () => {
    state = { ...state, status: 'stopped' };
    child = null;
  });

  await healthcheck(port, authToken);
  state = { port, authToken, status: 'ready' };
  return state;
}

export async function stopCanvasServer(): Promise<void> {
  if (!child) return;
  const proc = child;
  child = null;
  state = { ...state, status: 'stopped' };

  await new Promise<void>((resolve) => {
    const timeout = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve();
    }, 5000);

    proc.once('exit', () => {
      clearTimeout(timeout);
      resolve();
    });

    proc.kill('SIGTERM');
  });
}

export function getCanvasServerState(): CanvasServerState {
  return state;
}
