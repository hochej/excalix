import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AuthModal } from './components/AuthModal';
import { ChatPane } from './components/ChatPane';
import { ModelScopeModal } from './components/ModelScopeModal';
import { TabsBar } from './components/TabsBar';
import { TopBar } from './components/TopBar';
import { TreeModal } from './components/TreeModal';
import { CanvasState, ChatMessage, ModelOption, Tab } from './types';

const MIN_CHAT_WIDTH = 320;
const MIN_CANVAS_WIDTH = 500;
const DIVIDER_WIDTH = 5;

const query = new URLSearchParams(window.location.search);
const fallbackCanvasState: CanvasState | null =
  query.get('canvasPort') && query.get('canvasToken')
    ? {
        port: Number(query.get('canvasPort')),
        authToken: query.get('canvasToken') || '',
        status: 'ready'
      }
    : null;

const createId = (): string => Math.random().toString(36).slice(2);

function readStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function readChatWidth(): number {
  const value = Number(localStorage.getItem('excalix.chatWidth'));
  if (!Number.isFinite(value) || value < MIN_CHAT_WIDTH) return 460;
  return value;
}

function clampChatWidth(requested: number, container?: HTMLDivElement | null): number {
  if (!container) return Math.max(MIN_CHAT_WIDTH, requested);
  const rect = container.getBoundingClientRect();
  const maxChat = Math.max(MIN_CHAT_WIDTH, rect.width - MIN_CANVAS_WIDTH - DIVIDER_WIDTH);
  return Math.max(MIN_CHAT_WIDTH, Math.min(maxChat, requested));
}

function parseModelKey(key: string): { provider: string; modelId: string } | null {
  const [provider, ...rest] = key.split(':');
  const modelId = rest.join(':');
  if (!provider || !modelId) return null;
  return { provider, modelId };
}

/* ── App ── */

export function App(): JSX.Element {
  const [canvas, setCanvas] = useState<CanvasState | null>(fallbackCanvasState);
  const [tabs, setTabs] = useState<Tab[]>([{ id: createId(), name: 'Canvas 1', docId: 'default' }]);
  const [activeTabId, setActiveTabId] = useState<string>('');

  // Per-tab messages
  const [allMessages, setAllMessages] = useState<Record<string, ChatMessage[]>>({});
  const [prompt, setPrompt] = useState<string>('');
  const [isSending, setIsSending] = useState(false);

  const [chatWidth, setChatWidth] = useState<number>(() => readChatWidth());
  const [isDragging, setIsDragging] = useState(false);

  const [modelsOpen, setModelsOpen] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);
  const [treeOpen, setTreeOpen] = useState(false);

  const [provider, setProvider] = useState('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [authProviders, setAuthProviders] = useState<string[]>([]);

  const [allModels, setAllModels] = useState<ModelOption[]>([]);
  const [scopedModelKeys, setScopedModelKeys] = useState<string[]>(() =>
    readStringArray('excalix.scopedModels')
  );
  const [currentModelKey, setCurrentModelKey] = useState<string>('');

  const splitRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Refs for stable access in callbacks (avoids stale closures)
  const activeTabIdRef = useRef(activeTabId);
  activeTabIdRef.current = activeTabId;

  const activeTab = tabs.find((tab) => tab.id === activeTabId) || tabs[0];
  const activeDoc = activeTab?.docId || 'default';

  const activeDocRef = useRef(activeDoc);
  activeDocRef.current = activeDoc;

  const messages = allMessages[activeTabId] || [];

  const scopedModels = useMemo(() => {
    if (allModels.length === 0) return [];
    if (scopedModelKeys.length === 0) return allModels.slice(0, 8);
    const index = new Map(allModels.map((m) => [m.key, m]));
    return scopedModelKeys.map((k) => index.get(k)).filter((m): m is ModelOption => Boolean(m));
  }, [allModels, scopedModelKeys]);

  const visibleModels = scopedModels.length > 0 ? scopedModels : allModels;

  const frameUrl = useMemo(() => {
    if (!canvas || !activeTab) return '';
    const params = new URLSearchParams({
      docId: activeTab.docId,
      token: canvas.authToken,
      embedded: 'true'
    });
    return `http://127.0.0.1:${canvas.port}/?${params.toString()}`;
  }, [activeTab, canvas]);

  /* ── Message helpers ── */

  const pushMessage = useCallback((tabId: string, msg: ChatMessage) => {
    setAllMessages((prev) => ({
      ...prev,
      [tabId]: [...(prev[tabId] || []), msg]
    }));
  }, []);

  const updateTabMessages = useCallback(
    (tabId: string, updater: (prev: ChatMessage[]) => ChatMessage[]) => {
      setAllMessages((prev) => ({
        ...prev,
        [tabId]: updater(prev[tabId] || [])
      }));
    },
    []
  );

  const appendRuntimeMessage = useCallback(
    (text: string, status: ChatMessage['status'] = 'done') => {
      pushMessage(activeTabIdRef.current, {
        id: createId(),
        role: 'tool',
        text,
        status
      });
    },
    [pushMessage]
  );

  /* ── Refresh agent info ── */

  const refreshAgentInfo = useCallback(async () => {
    if (!window.excalix) return;

    try {
      const authResult = await window.excalix.getAuthStatus();
      setAuthProviders(authResult?.configuredProviders || []);
    } catch {
      setAuthProviders([]);
    }

    try {
      const modelResult = await window.excalix.listModels();
      const models = (modelResult?.models || []) as ModelOption[];
      setAllModels(models);
      if (models.length > 0 && scopedModelKeys.length === 0) {
        setScopedModelKeys(models.slice(0, 6).map((m) => m.key));
      }
    } catch {
      setAllModels([]);
    }

    try {
      const currentModelResult = await window.excalix.getCurrentModel();
      const key = currentModelResult?.model?.key;
      if (key) setCurrentModelKey(key);
    } catch {
      // no-op
    }
  }, [scopedModelKeys.length]);

  /* ── Effects ── */

  useEffect(() => {
    if (tabs.length > 0) setActiveTabId((prev) => prev || tabs[0].id);
  }, [tabs]);

  useEffect(() => {
    localStorage.setItem('excalix.scopedModels', JSON.stringify(scopedModelKeys));
  }, [scopedModelKeys]);

  useEffect(() => {
    if (!window.excalix) return;
    void window.excalix
      .getCanvasState()
      .then((state: CanvasState) => setCanvas(state))
      .catch(() => {});
    void refreshAgentInfo();
    const unsubscribe = window.excalix.onCanvasState((state: CanvasState) => setCanvas(state));
    return unsubscribe;
  }, [refreshAgentInfo]);

  useEffect(() => {
    const container = splitRef.current;
    if (!container) return;
    const updateFromDrag = (e: MouseEvent) => {
      if (!isDragging) return;
      const rect = container.getBoundingClientRect();
      const clamped = clampChatWidth(e.clientX - rect.left, container);
      setChatWidth(clamped);
      localStorage.setItem('excalix.chatWidth', String(Math.round(clamped)));
    };
    const stopDrag = () => {
      setIsDragging(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    window.addEventListener('mousemove', updateFromDrag);
    window.addEventListener('mouseup', stopDrag);
    return () => {
      window.removeEventListener('mousemove', updateFromDrag);
      window.removeEventListener('mouseup', stopDrag);
    };
  }, [isDragging]);

  useEffect(() => {
    const update = () => setChatWidth((prev) => clampChatWidth(prev, splitRef.current));
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (!currentModelKey && visibleModels.length > 0) setCurrentModelKey(visibleModels[0].key);
  }, [currentModelKey, visibleModels]);

  /* ── Slash commands ── */

  const handleSlashCommand = useCallback(
    async (input: string): Promise<boolean> => {
      const match = input.match(/^\/(\S+)(?:\s+(.*))?$/);
      if (!match) return false;
      const [, command, args] = match;
      const cmd = command.toLowerCase();
      const docId = activeDocRef.current;

      if (cmd === 'new') {
        updateTabMessages(activeTabIdRef.current, () => []);
        const result = await window.excalix.newSession(docId);
        appendRuntimeMessage(
          result?.ok ? 'New session started' : `Failed: ${result?.error}`,
          result?.ok ? 'done' : 'error'
        );
        return true;
      }

      if (cmd === 'compact') {
        appendRuntimeMessage('Compacting context...', 'running');
        const result = await window.excalix.compactSession(docId, args?.trim() || undefined);
        if (result?.ok) {
          appendRuntimeMessage(
            `Context compacted${result.originalTokens ? ` (${result.originalTokens} -> ${result.compactedTokens} tokens)` : ''}`,
            'done'
          );
        } else {
          appendRuntimeMessage(`Compaction failed: ${result?.error}`, 'error');
        }
        return true;
      }

      if (cmd === 'session') {
        const result = await window.excalix.getSessionInfo(docId);
        if (result?.ok) {
          const lines = [
            `Session: ${result.sessionId}`,
            `Doc: ${docId}`,
            `Messages: ${result.messageCount}`,
            result.model ? `Model: ${result.model.name} (${result.model.provider})` : 'Model: none',
            result.sessionFile ? `File: ${result.sessionFile}` : null
          ]
            .filter(Boolean)
            .join('\n');
          appendRuntimeMessage(lines);
        } else {
          appendRuntimeMessage(result?.error || 'Could not get session info', 'error');
        }
        return true;
      }

      if (cmd === 'name') {
        const name = args?.trim();
        if (!name) {
          appendRuntimeMessage('Usage: /name <name>', 'error');
          return true;
        }
        setTabs((prev) =>
          prev.map((t) => (t.id === activeTabIdRef.current ? { ...t, name } : t))
        );
        try {
          await window.excalix.nameSession(name, docId);
          appendRuntimeMessage(`Renamed to "${name}"`);
        } catch {
          appendRuntimeMessage(`Tab renamed to "${name}" (session rename not supported)`);
        }
        return true;
      }

      if (cmd === 'tree') {
        setTreeOpen(true);
        return true;
      }

      if (cmd === 'help') {
        appendRuntimeMessage(
          [
            '/new — start a new session',
            '/name <name> — rename tab and session',
            '/compact [instructions] — compact context window',
            '/session — show session info',
            '/tree — browse and navigate session history',
            '/help — show available commands'
          ].join('\n')
        );
        return true;
      }

      return false;
    },
    [appendRuntimeMessage, updateTabMessages]
  );

  /* ── Submit prompt ── */

  const submitPrompt = useCallback(
    async (overrideText?: string) => {
      const userPrompt = (overrideText ?? prompt).trim();
      if (!userPrompt || !window.excalix || isSending) return;

      const tabId = activeTabIdRef.current;
      const docId = activeDocRef.current;

      setPrompt('');

      // Slash commands
      if (userPrompt.startsWith('/')) {
        pushMessage(tabId, { id: createId(), role: 'user', text: userPrompt });
        setIsSending(true);
        try {
          const handled = await handleSlashCommand(userPrompt);
          if (handled) return;
        } catch (error) {
          appendRuntimeMessage(`Command failed: ${(error as Error).message}`, 'error');
          return;
        } finally {
          setIsSending(false);
        }
      }

      // Agent prompt
      const runtimeMessageId = createId();

      setIsSending(true);
      updateTabMessages(tabId, (prev) => [
        ...prev,
        ...(userPrompt.startsWith('/')
          ? []
          : [{ id: createId(), role: 'user' as const, text: userPrompt }]),
        {
          id: runtimeMessageId,
          role: 'tool' as const,
          text: 'Agent running canvas operations',
          status: 'running' as const
        }
      ]);

      try {
        const result = await window.excalix.promptAgent(userPrompt, docId);
        const rawText = result?.ok
          ? typeof result.result === 'string'
            ? result.result
            : JSON.stringify(result.result, null, 2)
          : String(result?.error || 'Unknown error');

        updateTabMessages(tabId, (prev) => {
          const runtimeStatus: ChatMessage['status'] = result?.ok ? 'done' : 'error';
          const next = prev.map((m): ChatMessage => {
            if (m.id !== runtimeMessageId) return m;
            return {
              ...m,
              text: result?.ok ? 'Canvas update complete' : 'Canvas update failed',
              status: runtimeStatus
            };
          });
          return [
            ...next,
            {
              id: createId(),
              role: 'assistant' as const,
              text: String(rawText).replace(/\n{3,}/g, '\n\n').trim() || '(no assistant text returned)'
            }
          ];
        });
      } catch (error) {
        updateTabMessages(tabId, (prev) => [
          ...prev.map((m): ChatMessage => {
            if (m.id !== runtimeMessageId) return m;
            return { ...m, text: 'Canvas update failed', status: 'error' };
          }),
          { id: createId(), role: 'assistant', text: `Error: ${(error as Error).message}` }
        ]);
      } finally {
        setIsSending(false);
      }
    },
    [appendRuntimeMessage, handleSlashCommand, isSending, prompt, pushMessage, updateTabMessages]
  );

  /* ── Tab lifecycle ── */

  const createTab = useCallback(async () => {
    const nextNumber = tabs.length + 1;
    const docId = `doc-${Date.now()}`;
    const nextTab = { id: createId(), name: `Canvas ${nextNumber}`, docId };
    setTabs((prev) => [...prev, nextTab]);
    setActiveTabId(nextTab.id);

    if (window.excalix) {
      try {
        await window.excalix.createSession(docId);
      } catch (error) {
        pushMessage(nextTab.id, {
          id: createId(),
          role: 'tool',
          text: `Session creation failed: ${(error as Error).message}`,
          status: 'error'
        });
      }
    }
  }, [pushMessage, tabs.length]);

  const closeTab = useCallback(
    (tabId: string) => {
      const tab = tabs.find((t) => t.id === tabId);
      setTabs((prev) => {
        if (prev.length <= 1) return prev;
        const idx = prev.findIndex((t) => t.id === tabId);
        const next = prev.filter((t) => t.id !== tabId);
        if (tabId === activeTabId) {
          setActiveTabId(next[Math.min(idx, next.length - 1)].id);
        }
        return next;
      });

      // Clean up messages
      setAllMessages((prev) => {
        const copy = { ...prev };
        delete copy[tabId];
        return copy;
      });

      // Destroy backend session
      if (tab && window.excalix) {
        void window.excalix.destroySession(tab.docId);
      }
    },
    [activeTabId, tabs]
  );

  /* ── Tree navigation ── */

  const handleTreeNavigate = useCallback(
    async (entryId: string, restoreCanvas: boolean) => {
      if (!window.excalix) return;
      const tabId = activeTabIdRef.current;
      const docId = activeDocRef.current;
      try {
        const result = await window.excalix.navigateTree(entryId, docId, restoreCanvas);
        if (result?.ok) {
          // Rebuild chat from the returned messages
          const rebuilt: ChatMessage[] = (result.messages || [])
            .filter((m: any) => m.role === 'user' || m.role === 'assistant')
            .map((m: any) => ({
              id: m.id || createId(),
              role: m.role as 'user' | 'assistant',
              text: m.text || '(empty)',
              status: 'done' as const
            }));

          updateTabMessages(tabId, () => rebuilt);

          // If pi returned editorText (navigating to a user message), pre-fill prompt
          if (result.editorText) {
            setPrompt(result.editorText);
          }

          const suffix = result.canvasRestored
            ? ' Canvas restored.'
            : restoreCanvas
              ? ' No canvas snapshot found for this entry.'
              : '';
          appendRuntimeMessage(
            `Navigated to entry (${result.messageCount} messages).${suffix}`
          );
        } else {
          appendRuntimeMessage(result?.error || 'Navigation failed', 'error');
        }
      } catch (error) {
        appendRuntimeMessage(`Navigation failed: ${(error as Error).message}`, 'error');
      }
    },
    [appendRuntimeMessage, updateTabMessages]
  );

  /* ── Canvas actions ── */

  const saveSession = useCallback(async () => {
    if (!window.excalix) return;
    try {
      const result = await window.excalix.saveSession(activeDocRef.current);
      if (result?.sessionId) appendRuntimeMessage(`Session saved: ${result.sessionId}`);
      else appendRuntimeMessage('Session save returned no id', 'error');
    } catch (error) {
      appendRuntimeMessage(`Save failed: ${(error as Error).message}`, 'error');
    }
  }, [appendRuntimeMessage]);

  const exportImage = useCallback(
    async (format: 'png' | 'svg') => {
      if (!window.excalix) return;
      const docId = activeDocRef.current;
      try {
        const result =
          format === 'png'
            ? await window.excalix.exportPng(docId)
            : await window.excalix.exportSvg(docId);
        appendRuntimeMessage(
          result?.ok
            ? `${format.toUpperCase()} export prepared`
            : `${format.toUpperCase()} export failed`,
          result?.ok ? 'done' : 'error'
        );
      } catch (error) {
        appendRuntimeMessage(`${format.toUpperCase()} export failed: ${(error as Error).message}`, 'error');
      }
    },
    [appendRuntimeMessage]
  );

  /* ── Model / Auth actions ── */

  const handleModelChange = useCallback(
    async (selected: string) => {
      setCurrentModelKey(selected);
      const parsed = parseModelKey(selected);
      if (!parsed || !window.excalix) return;
      const result = await window.excalix.setModel(parsed.provider, parsed.modelId);
      if (!result?.ok) appendRuntimeMessage(result?.error || 'Model switch failed', 'error');
    },
    [appendRuntimeMessage]
  );

  const handleImportPiAuth = useCallback(async () => {
    if (!window.excalix) return;
    await window.excalix.importPiAuth();
    await refreshAgentInfo();
    appendRuntimeMessage('Imported provider credentials from ~/.pi');
  }, [appendRuntimeMessage, refreshAgentInfo]);

  const handleSaveApiKey = useCallback(async () => {
    if (!window.excalix) return;
    const result = await window.excalix.setApiKey(provider.trim(), apiKey.trim());
    if (!result?.ok) {
      appendRuntimeMessage(result?.error || 'Failed to save API key', 'error');
      return;
    }
    setApiKey('');
    await refreshAgentInfo();
    appendRuntimeMessage(`Stored API key for ${provider.trim()}`);
    setAuthOpen(false);
  }, [apiKey, appendRuntimeMessage, provider, refreshAgentInfo]);

  /* ── Render ── */

  return (
    <div className="app-shell">
      <TopBar
        canvas={canvas}
        currentModelKey={currentModelKey}
        visibleModels={visibleModels}
        onModelChange={(v) => void handleModelChange(v)}
        onOpenScope={() => setModelsOpen(true)}
        onOpenAuth={() => setAuthOpen(true)}
      />

      <TabsBar
        tabs={tabs}
        activeTabId={activeTab?.id || ''}
        onSelectTab={setActiveTabId}
        onCreateTab={() => void createTab()}
        onCloseTab={closeTab}
      />

      <main className="workspace" ref={splitRef}>
        <ChatPane
          activeTabName={activeTab?.name || 'Canvas'}
          chatWidth={chatWidth}
          isSending={isSending}
          listRef={listRef}
          messages={messages}
          prompt={prompt}
          onPromptChange={setPrompt}
          onPromptSubmit={(text) => void submitPrompt(text)}
          onSave={() => void saveSession()}
          onExport={(format) => void exportImage(format)}
        />

        <div
          className={`splitter ${isDragging ? 'is-dragging' : ''}`}
          onMouseDown={() => {
            setIsDragging(true);
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';
          }}
        />

        <section className="canvas-pane">
          {frameUrl ? (
            <div className="canvas-frame-wrap">
              <iframe
                id="canvas-frame"
                title="Canvas"
                src={frameUrl}
                sandbox="allow-scripts allow-same-origin allow-downloads"
                referrerPolicy="no-referrer"
              />
            </div>
          ) : (
            <div className="canvas-pane__empty">Canvas unavailable</div>
          )}
        </section>
      </main>

      {modelsOpen ? (
        <ModelScopeModal
          allModels={allModels}
          scopedModelKeys={scopedModelKeys}
          setScopedModelKeys={setScopedModelKeys}
          onClose={() => setModelsOpen(false)}
        />
      ) : null}

      {authOpen ? (
        <AuthModal
          authProviders={authProviders}
          provider={provider}
          apiKey={apiKey}
          setProvider={setProvider}
          setApiKey={setApiKey}
          onImportPiAuth={handleImportPiAuth}
          onSaveKey={handleSaveApiKey}
          onClose={() => setAuthOpen(false)}
        />
      ) : null}

      {treeOpen ? (
        <TreeModal
          docId={activeDoc}
          onNavigate={(entryId, restoreCanvas) => void handleTreeNavigate(entryId, restoreCanvas)}
          onClose={() => setTreeOpen(false)}
        />
      ) : null}
    </div>
  );
}
