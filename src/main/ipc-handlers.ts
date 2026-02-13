import { ipcMain } from 'electron';
import { getCanvasServerState } from './canvas-server';

let agentRuntime: any = null;

export function setAgentRuntime(runtime: any): void {
  agentRuntime = runtime;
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
}
