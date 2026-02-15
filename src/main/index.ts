import { app, BrowserWindow } from 'electron';
import path from 'node:path';
import { registerIpcHandlers, setSharedRuntime, addDocSession } from './ipc-handlers';
import { startCanvasServer, stopCanvasServer } from './canvas-server';
import { createSharedRuntime, createDocSession, importPiAuthIfPresent } from './agent';
import { installAppMenu } from './menu';

let win: BrowserWindow | null = null;

async function createWindow(): Promise<void> {
  const canvas = await startCanvasServer();

  win = new BrowserWindow({
    width: 1440,
    height: 900,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#0f1117',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.mjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));

  win.webContents.on('did-finish-load', () => {
    win?.webContents.send('canvas:state', canvas);
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    const url = new URL(process.env.ELECTRON_RENDERER_URL);
    url.searchParams.set('canvasPort', String(canvas.port));
    url.searchParams.set('canvasToken', canvas.authToken);
    await win.loadURL(url.toString());
  } else {
    await win.loadFile(path.join(__dirname, '../renderer/index.html'), {
      query: {
        canvasPort: String(canvas.port),
        canvasToken: canvas.authToken
      }
    });
  }
}

app.whenReady().then(async () => {
  registerIpcHandlers();
  installAppMenu();
  importPiAuthIfPresent();

  await startCanvasServer();

  try {
    const runtime = await createSharedRuntime();
    setSharedRuntime(runtime);

    const ds = await createDocSession('default', runtime);
    addDocSession('default', ds);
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
