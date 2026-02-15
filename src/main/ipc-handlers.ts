import { ipcMain } from 'electron';
import { getCanvasServerState } from './canvas-server';
import { loadCanvasSession, saveCanvasSession } from './session-store';
import { importPiAuthIfPresent } from './agent';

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

    let assistantText = '';
    const unsubscribe = agentRuntime.session.subscribe((event: any) => {
      if (event?.type === 'message_update' && event?.assistantMessageEvent?.type === 'text_delta') {
        assistantText += event.assistantMessageEvent.delta || '';
      }
    });

    try {
      const enforcedPrompt = `${text}\n\n[Excalix runtime rule: for any drawing/diagram request, use canvas tools to update Excalidraw, do not answer with ASCII only.]`;
      await agentRuntime.session.prompt(enforcedPrompt);

      if (!assistantText.trim()) {
        const messages = agentRuntime.session.messages || [];
        const lastAssistant = [...messages].reverse().find((m: any) => m?.role === 'assistant');
        if (lastAssistant) {
          if (typeof lastAssistant.content === 'string') assistantText = lastAssistant.content;
          else if (Array.isArray(lastAssistant.content)) {
            assistantText = lastAssistant.content
              .filter((c: any) => c?.type === 'text')
              .map((c: any) => c.text || '')
              .join('\n');
          }
        }
      }

      return { ok: true, result: assistantText || '(no assistant text returned)' };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    } finally {
      unsubscribe();
    }
  });

  ipcMain.handle('agent:get-auth-status', async () => {
    if (!agentRuntime?.authStorage) return { configuredProviders: [] };
    return {
      configuredProviders: agentRuntime.authStorage.list()
    };
  });

  ipcMain.handle('agent:import-pi-auth', async () => {
    const imported = importPiAuthIfPresent();
    if (agentRuntime?.authStorage) {
      agentRuntime.authStorage.reload();
      agentRuntime.modelRegistry?.refresh?.();
    }
    return { ok: true, imported };
  });

  ipcMain.handle('agent:set-api-key', async (_event, provider: string, apiKey: string) => {
    if (!agentRuntime?.authStorage) return { ok: false, error: 'Auth storage unavailable' };
    if (!provider || !apiKey) return { ok: false, error: 'Provider and API key required' };

    agentRuntime.authStorage.set(provider, { type: 'api_key', key: apiKey });
    agentRuntime.authStorage.reload();
    agentRuntime.modelRegistry?.refresh?.();
    return { ok: true };
  });

  ipcMain.handle('agent:list-models', async () => {
    if (!agentRuntime?.modelRegistry) return { models: [] };

    const models = agentRuntime.modelRegistry.getAvailable().map((m: any) => ({
      provider: m.provider,
      id: m.id,
      name: m.name,
      key: `${m.provider}:${m.id}`
    }));

    return { models };
  });

  ipcMain.handle('agent:get-model', async () => {
    const model = agentRuntime?.session?.model;
    if (!model) return { model: null };
    return {
      model: {
        provider: model.provider,
        id: model.id,
        name: model.name,
        key: `${model.provider}:${model.id}`
      }
    };
  });

  ipcMain.handle('agent:set-model', async (_event, provider: string, modelId: string) => {
    if (!agentRuntime?.modelRegistry || !agentRuntime?.session) {
      return { ok: false, error: 'Agent runtime not initialized' };
    }

    const model = agentRuntime.modelRegistry.find(provider, modelId);
    if (!model) return { ok: false, error: `Model not found: ${provider}/${modelId}` };

    await agentRuntime.session.setModel(model);
    return { ok: true, model: { provider: model.provider, id: model.id, name: model.name } };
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
