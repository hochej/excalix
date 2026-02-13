import { ipcMain } from 'electron';
import { getCanvasServerState } from './canvas-server';

export function registerIpcHandlers(): void {
  ipcMain.handle('canvas:get-state', () => getCanvasServerState());
}
