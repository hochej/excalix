import { ipcMain } from 'electron';
import { getCanvasServerState } from './canvas-server';
import { fetchCanvasSnapshot, saveCanvasSession } from './session-store';
import { importPiAuthIfPresent, createDocSession, type SharedRuntime, type DocSession } from './agent';

/* ── Session registry ── */

let shared: SharedRuntime | null = null;
const docSessions = new Map<string, DocSession>();

/* ── Canvas snapshot helpers ── */

async function snapshotCanvas(docId: string, entryId: string): Promise<boolean> {
  try {
    const canvas = getCanvasServerState();
    const { url, headers } = {
      url: `http://127.0.0.1:${canvas.port}/api/docs/${encodeURIComponent(docId)}/snapshots`,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${canvas.authToken}`
      }
    };
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: entryId })
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function restoreCanvasSnapshot(docId: string, entryId: string): Promise<boolean> {
  try {
    const canvas = getCanvasServerState();
    const base = `http://127.0.0.1:${canvas.port}/api/docs/${encodeURIComponent(docId)}`;
    const headers = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${canvas.authToken}`
    };

    // Fetch snapshot
    const snapRes = await fetch(`${base}/snapshots/${encodeURIComponent(entryId)}`, { headers });
    if (!snapRes.ok) return false;
    const snapData = await snapRes.json();
    const elements = snapData?.snapshot?.elements || [];

    // Clear canvas first (broadcasts canvas_cleared which the frontend handles)
    await fetch(`${base}/elements/clear`, { method: 'DELETE', headers });

    // Batch-create snapshot elements (broadcasts elements_batch_created which the frontend handles)
    if (elements.length > 0) {
      const batchRes = await fetch(`${base}/elements/batch`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ elements })
      });
      return batchRes.ok;
    }

    return true;
  } catch {
    return false;
  }
}

async function listCanvasSnapshots(docId: string): Promise<Set<string>> {
  try {
    const canvas = getCanvasServerState();
    const url = `http://127.0.0.1:${canvas.port}/api/docs/${encodeURIComponent(docId)}/snapshots`;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${canvas.authToken}` }
    });
    if (!res.ok) return new Set();
    const data = await res.json();
    return new Set((data.snapshots || []).map((s: any) => s.name));
  } catch {
    return new Set();
  }
}

export function setSharedRuntime(runtime: SharedRuntime): void {
  shared = runtime;
}

export function addDocSession(docId: string, ds: DocSession): void {
  docSessions.set(docId, ds);
}

function getDoc(docId: string): DocSession | undefined {
  return docSessions.get(docId);
}

function canvasApi(docId: string, path: string): { url: string; headers: HeadersInit } {
  const canvas = getCanvasServerState();
  return {
    url: `http://127.0.0.1:${canvas.port}/api/docs/${encodeURIComponent(docId)}${path}`,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${canvas.authToken}`
    }
  };
}

/* ── Register all IPC handlers ── */

export function registerIpcHandlers(): void {
  ipcMain.handle('canvas:get-state', () => getCanvasServerState());

  // ── Session lifecycle ──

  ipcMain.handle('agent:create-session', async (_event, docId: string) => {
    if (docSessions.has(docId)) return { ok: true };
    if (!shared) return { ok: false, error: 'Shared runtime not initialized' };
    try {
      const ds = await createDocSession(docId, shared);

      // Inherit model from an existing session if available
      const existing = docSessions.values().next().value as DocSession | undefined;
      if (existing?.session?.model && ds.session.setModel) {
        await ds.session.setModel(existing.session.model);
      }

      docSessions.set(docId, ds);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });

  ipcMain.handle('agent:destroy-session', async (_event, docId: string) => {
    const ds = docSessions.get(docId);
    if (ds?.session?.dispose) {
      try {
        ds.session.dispose();
      } catch {
        // best-effort
      }
    }
    docSessions.delete(docId);
    return { ok: true };
  });

  // ── Prompt ──

  ipcMain.handle('agent:prompt', async (_event, text: string, docId: string) => {
    const ds = getDoc(docId);
    if (!ds?.session) return { ok: false, error: `No session for doc: ${docId}` };

    let assistantText = '';
    const unsubscribe = ds.session.subscribe((event: any) => {
      if (event?.type === 'message_update' && event?.assistantMessageEvent?.type === 'text_delta') {
        assistantText += event.assistantMessageEvent.delta || '';
      }
    });

    try {
      const enforcedPrompt = `${text}\n\n[Excalix runtime rule: for any drawing/diagram request, use canvas tools to update Excalidraw, do not answer with ASCII only.]`;
      await ds.session.prompt(enforcedPrompt);

      if (!assistantText.trim()) {
        const messages = ds.session.messages || [];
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

      // Auto-snapshot canvas state keyed to the new leaf entry
      try {
        const sm = ds.sessionManager as any;
        const leafId = typeof sm.getLeafId === 'function' ? sm.getLeafId() : null;
        if (leafId) {
          await snapshotCanvas(docId, leafId);
        }
      } catch {
        // best-effort — don't fail the prompt
      }

      return { ok: true, result: assistantText || '(no assistant text returned)' };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    } finally {
      unsubscribe();
    }
  });

  // ── Session tree ──

  ipcMain.handle('agent:get-tree', async (_event, docId: string) => {
    const ds = getDoc(docId);
    if (!ds?.session) return { ok: false, error: `No session for doc: ${docId}` };

    try {
      const sm = ds.sessionManager as any;

      // Use getTree() for the full tree (all branches), not getBranch() (current path only)
      const tree: any[] =
        typeof sm.getTree === 'function' ? sm.getTree() : [];
      const leafId: string | null =
        typeof sm.getLeafId === 'function' ? sm.getLeafId() : null;

      // Build set of IDs on the active path (root → current leaf)
      const activePath = new Set<string>();
      if (leafId) {
        const branch: any[] =
          typeof sm.getBranch === 'function' ? sm.getBranch() : [];
        for (const e of branch) {
          activePath.add(e.id);
        }
      }

      // Fetch which entries have canvas snapshots
      const snapshotNames = await listCanvasSnapshots(docId);

      // Recursively convert SessionTreeNode[] → our TreeNode[]
      function convertNode(node: any): any {
        const entry = node.entry || {};
        const entryType: string = entry.type || 'unknown';
        let role = '';
        let preview = '';

        if (entryType === 'message') {
          const msg = entry.message || {};
          role = msg.role || '';
          if (typeof msg.content === 'string') {
            preview = msg.content;
          } else if (Array.isArray(msg.content)) {
            preview = msg.content
              .filter((c: any) => c?.type === 'text')
              .map((c: any) => c.text || '')
              .join(' ');
          }
        } else if (entryType === 'compaction') {
          const tokens = Math.round((entry.tokensBefore || 0) / 1000);
          preview = `Compaction (${tokens}k tokens)`;
        } else if (entryType === 'branch_summary') {
          preview = entry.summary || '(branch summary)';
        } else if (entryType === 'model_change') {
          preview = `Model: ${entry.modelId || '?'}`;
        } else if (entryType === 'thinking_level_change') {
          preview = `Thinking: ${entry.thinkingLevel || '?'}`;
        } else if (entryType === 'session_info') {
          preview = `Session: ${entry.name || '(unnamed)'}`;
        } else if (entryType === 'custom_message') {
          const content = entry.content;
          if (typeof content === 'string') preview = content;
          else if (Array.isArray(content)) {
            preview = content
              .filter((c: any) => c?.type === 'text')
              .map((c: any) => c.text || '')
              .join(' ');
          }
        }

        return {
          id: entry.id,
          entryType,
          role,
          preview: preview.replace(/\n+/g, ' ').slice(0, 200),
          isLeaf: entry.id === leafId,
          isOnActivePath: activePath.has(entry.id),
          hasSnapshot: snapshotNames.has(entry.id),
          label: node.label || undefined,
          children: (node.children || []).map(convertNode)
        };
      }

      const nodes = tree.map(convertNode);

      return { ok: true, tree: nodes, leafId };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });

  ipcMain.handle(
    'agent:navigate-tree',
    async (_event, entryId: string, docId: string, restoreCanvas?: boolean) => {
      const ds = getDoc(docId);
      if (!ds?.session) return { ok: false, error: `No session for doc: ${docId}` };
      try {
        let editorText: string | undefined;

        if (typeof ds.session.navigateTree === 'function') {
          // Pi's navigateTree handles branching:
          // - For user messages: sets leaf to parentId, returns editorText
          // - For other entries: sets leaf to targetId
          // - Calls sessionManager.branch() internally — append-only, no history lost
          const result = await ds.session.navigateTree(entryId);
          if (result?.cancelled) return { ok: false, error: 'Navigation cancelled' };
          editorText = result?.editorText;
        }

        // Rebuild messages from the session state after navigation
        const rawMessages: any[] = ds.session.messages || [];
        const chatMessages = rawMessages.map((m: any, i: number) => {
          let text = '';
          if (typeof m.content === 'string') {
            text = m.content;
          } else if (Array.isArray(m.content)) {
            text = m.content
              .filter((c: any) => c?.type === 'text')
              .map((c: any) => c.text || '')
              .join('\n');
          }
          return {
            id: `restored-${i}`,
            role: m.role === 'user' ? 'user' : m.role === 'assistant' ? 'assistant' : 'tool',
            text: text.replace(/\n{3,}/g, '\n\n').trim() || '(empty)',
            status: 'done'
          };
        });

        // Optionally restore canvas snapshot
        let canvasRestored = false;
        if (restoreCanvas) {
          canvasRestored = await restoreCanvasSnapshot(docId, entryId);
        }

        return {
          ok: true,
          messageCount: chatMessages.length,
          messages: chatMessages,
          canvasRestored,
          editorText
        };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    }
  );

  // ── Slash commands ──

  ipcMain.handle('agent:name-session', async (_event, name: string, docId: string) => {
    const ds = getDoc(docId);
    if (!ds?.session) return { ok: false, error: `No session for doc: ${docId}` };
    try {
      const sm = ds.sessionManager as any;
      if (typeof sm?.setName === 'function') sm.setName(name);
      else if (typeof sm?.rename === 'function') sm.rename(name);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });

  ipcMain.handle('agent:new-session', async (_event, docId: string) => {
    const ds = getDoc(docId);
    if (!ds?.session) return { ok: false, error: `No session for doc: ${docId}` };
    try {
      await ds.session.newSession();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });

  ipcMain.handle('agent:compact', async (_event, docId: string, instructions?: string) => {
    const ds = getDoc(docId);
    if (!ds?.session) return { ok: false, error: `No session for doc: ${docId}` };
    try {
      const result = await ds.session.compact(instructions || undefined);
      return {
        ok: true,
        originalTokens: result?.originalTokens,
        compactedTokens: result?.compactedTokens
      };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });

  ipcMain.handle('agent:session-info', async (_event, docId: string) => {
    const ds = getDoc(docId);
    if (!ds?.session) return { ok: false, error: `No session for doc: ${docId}` };
    const session = ds.session;
    const messages = session.messages || [];
    const model = session.model;
    return {
      ok: true,
      sessionId: session.sessionId || '(in-memory)',
      sessionFile: session.sessionFile || null,
      messageCount: messages.length,
      model: model ? { provider: model.provider, id: model.id, name: model.name } : null,
      isStreaming: session.isStreaming || false
    };
  });

  // ── Auth ──

  ipcMain.handle('agent:get-auth-status', async () => {
    if (!shared?.authStorage) return { configuredProviders: [] };
    return { configuredProviders: shared.authStorage.list() };
  });

  ipcMain.handle('agent:import-pi-auth', async () => {
    const imported = importPiAuthIfPresent();
    if (shared?.authStorage) {
      shared.authStorage.reload();
      shared.modelRegistry?.refresh?.();
    }
    return { ok: true, imported };
  });

  ipcMain.handle('agent:set-api-key', async (_event, provider: string, apiKey: string) => {
    if (!shared?.authStorage) return { ok: false, error: 'Auth storage unavailable' };
    if (!provider || !apiKey) return { ok: false, error: 'Provider and API key required' };

    shared.authStorage.set(provider, { type: 'api_key', key: apiKey });
    shared.authStorage.reload();
    shared.modelRegistry?.refresh?.();
    return { ok: true };
  });

  // ── Models (global — applies to all sessions) ──

  ipcMain.handle('agent:list-models', async () => {
    if (!shared?.modelRegistry) return { models: [] };

    const models = shared.modelRegistry.getAvailable().map((m: any) => ({
      provider: m.provider,
      id: m.id,
      name: m.name,
      key: `${m.provider}:${m.id}`
    }));

    return { models };
  });

  ipcMain.handle('agent:get-model', async () => {
    // Return model from any active session (they share the same model)
    const ds = docSessions.values().next().value as DocSession | undefined;
    const model = ds?.session?.model;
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
    if (!shared?.modelRegistry) return { ok: false, error: 'Runtime not initialized' };

    const model = shared.modelRegistry.find(provider, modelId);
    if (!model) return { ok: false, error: `Model not found: ${provider}/${modelId}` };

    // Update all active sessions
    for (const ds of docSessions.values()) {
      try {
        await ds.session.setModel(model);
      } catch {
        // best-effort per session
      }
    }

    return { ok: true, model: { provider: model.provider, id: model.id, name: model.name } };
  });

  // ── Canvas save / export ──

  ipcMain.handle('canvas:save', async (_event, docId: string) => {
    const canvas = getCanvasServerState();
    const sessionId = `session-${Date.now()}`;
    const saved = await saveCanvasSession({
      sessionId,
      docId: docId || 'default',
      canvasBaseUrl: `http://127.0.0.1:${canvas.port}`,
      authToken: canvas.authToken
    });
    return { ok: true, sessionId, ...saved };
  });

  ipcMain.handle('canvas:export-png', async (_event, docId: string) => {
    const { url, headers } = canvasApi(docId || 'default', '/export/image');
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ format: 'png', background: true })
    });
    const data = await response.json();
    return { ok: response.ok, data };
  });

  ipcMain.handle('canvas:export-svg', async (_event, docId: string) => {
    const { url, headers } = canvasApi(docId || 'default', '/export/image');
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ format: 'svg', background: true })
    });
    const data = await response.json();
    return { ok: response.ok, data };
  });
}
