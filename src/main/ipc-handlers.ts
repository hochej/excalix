import { ipcMain } from 'electron';
import { getCanvasServerState } from './canvas-server';
import { loadCanvasSession, saveCanvasSession } from './session-store';

let agentRuntime: any = null;

export function setAgentRuntime(runtime: any): void {
  agentRuntime = runtime;
}

function canvasApi(path: string): { url: string; headers: HeadersInit } {
  const canvas = getCanvasServerState();
  return {
    url: `http://127.0.0.1:${canvas.port}/api/docs/default${path}`,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${canvas.authToken}`
    }
  };
}

export function registerIpcHandlers(): void {
  ipcMain.handle('canvas:get-state', () => getCanvasServerState());

  ipcMain.handle('agent:prompt', async (_event, text: string) => {
    if (!agentRuntime?.session) {
      return { ok: false, error: 'Agent runtime not initialized' };
    }

    const result = await agentRuntime.session.prompt(text);
    return { ok: true, result };
  });

  ipcMain.handle('canvas:save', async () => {
    const canvas = getCanvasServerState();
    const sessionId = `session-${Date.now()}`;
    const saved = await saveCanvasSession({
      sessionId,
      docId: 'default',
      canvasBaseUrl: `http://127.0.0.1:${canvas.port}`,
      authToken: canvas.authToken
    });
    return { ok: true, sessionId, ...saved };
  });

  ipcMain.handle('canvas:open', async (_event, sessionId: string) => {
    const loaded = loadCanvasSession(sessionId);
    const { url, headers } = canvasApi('/elements/sync');

    await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ elements: loaded.canvas.elements || [], timestamp: new Date().toISOString() })
    });

    return { ok: true, checkpoint: loaded.checkpoint };
  });

  ipcMain.handle('canvas:export-png', async () => {
    const { url, headers } = canvasApi('/export/image');
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ format: 'png', background: true })
    });
    const data = await response.json();
    return { ok: response.ok, data };
  });

  ipcMain.handle('canvas:export-svg', async () => {
    const { url, headers } = canvasApi('/export/image');
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ format: 'svg', background: true })
    });
    const data = await response.json();
    return { ok: response.ok, data };
  });
}
