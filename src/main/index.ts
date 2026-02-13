import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { registerIpcHandlers, setAgentRuntime } from './ipc-handlers';
import { startCanvasServer, stopCanvasServer } from './canvas-server';
import { createAgentRuntime, importPiAuthIfPresent } from './agent';
import { installAppMenu } from './menu';

let win: BrowserWindow | null = null;

async function createWindow(): Promise<void> {
  const canvas = await startCanvasServer();

  win = new BrowserWindow({
    width: 1440,
    height: 900,
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.webContents.on('did-finish-load', () => {
    win?.webContents.send('canvas:state', canvas);
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    await win.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    await win.loadFile(path.join(__dirname, '../renderer/index.html'));
  }
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  installAppMenu();
  importPiAuthIfPresent();

  await startCanvasServer();

  try {
    const runtime = await createAgentRuntime();
    setAgentRuntime(runtime);
  } catch (error) {
    console.error('Failed to initialize agent runtime', error);
  }

  await createWindow();

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) await createWindow();
  });
});

app.on('window-all-closed', async () => {
  await stopCanvasServer();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', async () => {
  await stopCanvasServer();
});

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception', error);
});

process.on('unhandledRejection', (error) => {
  console.error('Unhandled rejection', error);
});
