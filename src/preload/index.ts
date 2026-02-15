import { contextBridge, ipcRenderer } from 'electron';

const api = {
  // Canvas
  getCanvasState: () => ipcRenderer.invoke('canvas:get-state'),
  saveSession: (docId: string) => ipcRenderer.invoke('canvas:save', docId),
  exportPng: (docId: string) => ipcRenderer.invoke('canvas:export-png', docId),
  exportSvg: (docId: string) => ipcRenderer.invoke('canvas:export-svg', docId),
  onCanvasState: (handler: (state: any) => void) => {
    const listener = (_event: unknown, state: unknown) => handler(state);
    ipcRenderer.on('canvas:state', listener);
    return () => {
      ipcRenderer.removeListener('canvas:state', listener);
    };
  },

  // Session lifecycle
  createSession: (docId: string) => ipcRenderer.invoke('agent:create-session', docId),
  destroySession: (docId: string) => ipcRenderer.invoke('agent:destroy-session', docId),

  // Agent (per-doc)
  promptAgent: (text: string, docId: string) => ipcRenderer.invoke('agent:prompt', text, docId),
  newSession: (docId: string) => ipcRenderer.invoke('agent:new-session', docId),
  compactSession: (docId: string, instructions?: string) => ipcRenderer.invoke('agent:compact', docId, instructions),
  getSessionInfo: (docId: string) => ipcRenderer.invoke('agent:session-info', docId),
  nameSession: (name: string, docId: string) => ipcRenderer.invoke('agent:name-session', name, docId),
  getTree: (docId: string) => ipcRenderer.invoke('agent:get-tree', docId),
  navigateTree: (entryId: string, docId: string, restoreCanvas?: boolean) =>
    ipcRenderer.invoke('agent:navigate-tree', entryId, docId, restoreCanvas),

  // Auth (global)
  getAuthStatus: () => ipcRenderer.invoke('agent:get-auth-status'),
  importPiAuth: () => ipcRenderer.invoke('agent:import-pi-auth'),
  setApiKey: (provider: string, apiKey: string) => ipcRenderer.invoke('agent:set-api-key', provider, apiKey),

  // Models (global)
  listModels: () => ipcRenderer.invoke('agent:list-models'),
  getCurrentModel: () => ipcRenderer.invoke('agent:get-model'),
  setModel: (provider: string, modelId: string) => ipcRenderer.invoke('agent:set-model', provider, modelId)
};

contextBridge.exposeInMainWorld('excalix', api);

declare global {
  interface Window {
    excalix: typeof api;
  }
}
