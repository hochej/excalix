import { contextBridge, ipcRenderer } from 'electron';

const api = {
  getCanvasState: () => ipcRenderer.invoke('canvas:get-state'),
  promptAgent: (text: string) => ipcRenderer.invoke('agent:prompt', text),
  getAuthStatus: () => ipcRenderer.invoke('agent:get-auth-status'),
  importPiAuth: () => ipcRenderer.invoke('agent:import-pi-auth'),
  setApiKey: (provider: string, apiKey: string) => ipcRenderer.invoke('agent:set-api-key', provider, apiKey),
  listModels: () => ipcRenderer.invoke('agent:list-models'),
  getCurrentModel: () => ipcRenderer.invoke('agent:get-model'),
  setModel: (provider: string, modelId: string) => ipcRenderer.invoke('agent:set-model', provider, modelId),
  saveSession: () => ipcRenderer.invoke('canvas:save'),
  openSession: (sessionId: string) => ipcRenderer.invoke('canvas:open', sessionId),
  exportPng: () => ipcRenderer.invoke('canvas:export-png'),
  exportSvg: () => ipcRenderer.invoke('canvas:export-svg'),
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
