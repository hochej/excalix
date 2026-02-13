import { contextBridge, ipcRenderer } from 'electron';

const api = {
  getCanvasState: () => ipcRenderer.invoke('canvas:get-state'),
  promptAgent: (text: string) => ipcRenderer.invoke('agent:prompt', text),
  onCanvasState: (handler: (state: any) => void) => {
    const listener = (_event: unknown, state: unknown) => handler(state);
    ipcRenderer.on('canvas:state', listener);
    return () => {
      ipcRenderer.removeListener('canvas:state', listener);
    };
  }
};

contextBridge.exposeInMainWorld('excalix', api);

declare global {
  interface Window {
    excalix: typeof api;
  }
}
