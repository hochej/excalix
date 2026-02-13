import React, { useEffect, useMemo, useRef, useState } from 'react';

interface CanvasState {
  port: number;
  authToken: string;
  status: 'starting' | 'ready' | 'error' | 'stopped';
}

type RailMode = 'compact' | 'quiet' | 'debug';

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  text: string;
  toolName?: string;
  status?: 'running' | 'done' | 'error';
  details?: string;
};

type CanvasTab = { id: string; name: string; docId: string };

function uid(): string {
  return Math.random().toString(36).slice(2);
}

function readNum(key: string, fallback: number): number {
  const raw = localStorage.getItem(key);
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export function App(): JSX.Element {
  const [canvas, setCanvas] = useState<CanvasState | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [selection, setSelection] = useState<string[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [prompt, setPrompt] = useState('');
  const [split, setSplit] = useState<number>(() => readNum('excalix.split', 35));
  const [chatCollapsed, setChatCollapsed] = useState<boolean>(() => localStorage.getItem('excalix.chatCollapsed') === '1');
  const [canvasCollapsed, setCanvasCollapsed] = useState<boolean>(() => localStorage.getItem('excalix.canvasCollapsed') === '1');
  const [railMode, setRailMode] = useState<RailMode>('compact');
  const [lastSessionId, setLastSessionId] = useState('');
  const [tabs, setTabs] = useState<CanvasTab[]>([{ id: uid(), name: 'Default', docId: 'default' }]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [chatSearch, setChatSearch] = useState('');
  const [settings, setSettings] = useState({ model: 'default', systemPromptAppend: '', skills: true });

  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    window.excalix.getCanvasState().then(setCanvas);
    const unsubscribe = window.excalix.onCanvasState((state) => setCanvas(state));
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!activeTabId && tabs.length > 0) {
      setActiveTabId(tabs[0]!.id);
    }
  }, [activeTabId, tabs]);

  useEffect(() => {
    localStorage.setItem('excalix.split', String(split));
  }, [split]);

  useEffect(() => {
    localStorage.setItem('excalix.chatCollapsed', chatCollapsed ? '1' : '0');
  }, [chatCollapsed]);

  useEffect(() => {
    localStorage.setItem('excalix.canvasCollapsed', canvasCollapsed ? '1' : '0');
  }, [canvasCollapsed]);

  const canvasOrigin = useMemo(() => {
    if (!canvas?.port) return null;
    return `http://127.0.0.1:${canvas.port}`;
  }, [canvas?.port]);

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];

  const frameUrl = useMemo(() => {
    if (!canvasOrigin || !canvas?.authToken || !activeTab) return '';
    const params = new URLSearchParams({
      docId: activeTab.docId,
      token: canvas.authToken,
      embedded: 'true'
    });
    return `${canvasOrigin}/?${params.toString()}`;
  }, [canvasOrigin, canvas?.authToken, activeTab]);

  useEffect(() => {
    if (!canvasOrigin) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== canvasOrigin) return;
      const data = event.data;
      if (data?.type === 'excalix:selection' && Array.isArray(data.elementIds)) {
        setSelection(data.elementIds);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [canvasOrigin]);

  useEffect(() => {
    const container = listRef.current;
    if (!container) return;
    container.scrollTop = container.scrollHeight;
  }, [messages]);

  const postTheme = () => {
    const iframe = document.getElementById('canvas-frame') as HTMLIFrameElement | null;
    if (!iframe?.contentWindow || !canvasOrigin) return;
    iframe.contentWindow.postMessage({ type: 'excalix:theme', theme }, canvasOrigin);
  };

  const submitPrompt = async () => {
    if (!prompt.trim()) return;
    const base = selection.length > 0 ? `${prompt}\n\nSelected elements: ${selection.join(', ')}` : prompt;
    const composed = `${base}\n\nActive docId: ${activeTab?.docId || 'default'}`;
    const toolId = uid();

    setMessages((prev) => [
      ...prev,
      { id: uid(), role: 'user', text: prompt },
      { id: toolId, role: 'tool', text: 'agent:prompt', toolName: 'agent:prompt', status: 'running' }
    ]);
    setPrompt('');

    const startedAt = Date.now();
    const result = await window.excalix.promptAgent(composed);
    const ms = Date.now() - startedAt;

    setMessages((prev) => {
      const next = prev.map((m) => {
        if (m.id !== toolId) return m;
        return {
          ...m,
          status: (result?.ok ? 'done' : 'error') as 'done' | 'error',
          text: result?.ok ? `agent:prompt complete (${ms}ms)` : `agent:prompt failed: ${result?.error || 'unknown'}`,
          details: typeof result?.result === 'string' ? result.result : JSON.stringify(result?.result, null, 2)
        };
      });

      if (!result?.ok) {
        next.push({ id: uid(), role: 'assistant', text: `Error: ${result?.error || 'Unknown failure'}` });
        return next;
      }

      const output = typeof result.result === 'string' ? result.result : JSON.stringify(result.result, null, 2);
      next.push({ id: uid(), role: 'assistant', text: output });
      return next;
    });
  };

  const isDark = theme === 'dark';
  const colors = {
    bg: isDark ? '#0f1117' : '#fafbfc',
    border: isDark ? '#252838' : '#e2e5ec',
    user: isDark ? '#e1e4ed' : '#1a1d27',
    assistant: isDark ? '#b4bac8' : '#3d4455',
    tool: isDark ? '#818da8' : '#737d94',
    inputBg: isDark ? '#161822' : '#ffffff'
  };

  const columns = chatCollapsed ? '40px 1fr' : canvasCollapsed ? '1fr 40px' : `${split}% ${100 - split}%`;
  const displayMessages = chatSearch
    ? messages.filter((m) => m.text.toLowerCase().includes(chatSearch.toLowerCase()))
    : messages;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', background: colors.bg, color: colors.user, transition: 'all 200ms ease' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 10px', borderBottom: `1px solid ${colors.border}`, fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12 }}>
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTabId(tab.id)}
            style={{
              border: 0,
              background: tab.id === activeTabId ? (isDark ? '#1c2130' : '#e8edf5') : 'transparent',
              color: 'inherit',
              padding: '4px 8px'
            }}
          >
            {tab.name}
          </button>
        ))}
        <button
          onClick={() => {
            const idx = tabs.length + 1;
            const newTab = { id: uid(), name: `Tab ${idx}`, docId: `doc-${idx}` };
            setTabs((prev) => [...prev, newTab]);
            setActiveTabId(newTab.id);
          }}
        >
          +
        </button>
        <input
          value={chatSearch}
          onChange={(e) => setChatSearch(e.target.value)}
          placeholder="Search chat"
          style={{ marginLeft: 'auto', minWidth: 140 }}
        />
        <button onClick={() => setSettingsOpen(true)}>⚙</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: columns, flex: 1 }}>
      <section style={{ borderRight: `1px solid ${colors.border}`, display: 'flex', flexDirection: 'column' }}>
        {chatCollapsed ? (
          <button style={{ height: '100%', border: 0, background: 'transparent' }} onClick={() => setChatCollapsed(false)}>
            ▶
          </button>
        ) : (
          <>
            <header style={{ padding: '10px 12px', borderBottom: `1px solid ${colors.border}`, display: 'flex', justifyContent: 'space-between' }}>
              <div style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, opacity: 0.8 }}>
                status={canvas?.status ?? 'loading'} port={canvas?.port ?? '-'} {lastSessionId ? `sid=${lastSessionId}` : ''}
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <select value={railMode} onChange={(e) => setRailMode(e.target.value as RailMode)}>
                  <option value="compact">compact</option>
                  <option value="quiet">quiet</option>
                  <option value="debug">debug</option>
                </select>
                <button onClick={() => setChatCollapsed(true)}>◀</button>
              </div>
            </header>

            {!canvasCollapsed && (
              <div style={{ padding: '6px 12px', borderBottom: `1px solid ${colors.border}` }}>
                <input type="range" min={25} max={60} value={split} onChange={(e) => setSplit(Number(e.target.value))} />
              </div>
            )}

            <div ref={listRef} style={{ flex: 1, overflow: 'auto', padding: '14px 16px', display: 'grid', gap: 10 }}>
              {displayMessages.length === 0 && (
                <div style={{ opacity: 0.55, textAlign: 'center', marginTop: 40 }}>
                  <div style={{ fontSize: 24 }}>✎</div>
                  <div>What would you like to draw?</div>
                </div>
              )}

              {displayMessages.map((msg) => {
                if (msg.role === 'tool') {
                  if (railMode === 'quiet') return null;
                  return (
                    <div key={msg.id} style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, color: colors.tool }}>
                      <span style={{ marginRight: 8, color: msg.status === 'running' ? '#5b9cf5' : '#3d4455' }}>┊</span>
                      {msg.toolName} {msg.status === 'running' ? '⏳' : msg.status === 'done' ? '✓' : '✗'}
                      <span style={{ marginLeft: 8, opacity: 0.9 }}>{msg.text}</span>
                      {railMode === 'debug' && msg.details && <pre style={{ whiteSpace: 'pre-wrap', opacity: 0.85 }}>{msg.details}</pre>}
                    </div>
                  );
                }

                return (
                  <div key={msg.id} style={{ fontSize: 14, lineHeight: 1.45, whiteSpace: 'pre-wrap', color: msg.role === 'user' ? colors.user : colors.assistant }}>
                    {msg.text}
                  </div>
                );
              })}

              {railMode === 'quiet' && messages.some((m) => m.role === 'tool') && (
                <div style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, color: colors.tool }}>
                  ┊ AI updated canvas ({messages.filter((m) => m.role === 'tool').length} ops)
                </div>
              )}
            </div>

            <footer style={{ borderTop: `1px solid ${colors.border}`, padding: 10 }}>
              {selection.length > 0 && (
                <div style={{ marginBottom: 8, fontSize: 12, opacity: 0.8, fontFamily: 'ui-monospace, Menlo, monospace' }}>◆ {selection.length} selected</div>
              )}
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="Type a message..."
                rows={3}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void submitPrompt();
                  }
                }}
                style={{ width: '100%', resize: 'none', border: `1px solid ${colors.border}`, background: colors.inputBg, color: 'inherit', padding: 8, fontSize: 14 }}
              />
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <button onClick={() => void submitPrompt()}>Send</button>
                <button
                  onClick={() => {
                    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
                    setTimeout(postTheme, 10);
                  }}
                >
                  Theme
                </button>
              </div>

              <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                <button
                  onClick={async () => {
                    const saved = await window.excalix.saveSession();
                    if (saved?.sessionId) setLastSessionId(saved.sessionId);
                  }}
                >
                  Save Session
                </button>
                <button
                  onClick={async () => {
                    if (!lastSessionId) return;
                    await window.excalix.openSession(lastSessionId);
                  }}
                >
                  Resume Last
                </button>
                <button onClick={async () => void (await window.excalix.exportPng())}>Export PNG</button>
                <button onClick={async () => void (await window.excalix.exportSvg())}>Export SVG</button>
              </div>
            </footer>
          </>
        )}
      </section>

      <section>
        {canvasCollapsed ? (
          <button style={{ width: '100%', height: '100%', border: 0, background: 'transparent' }} onClick={() => setCanvasCollapsed(false)}>
            ◀
          </button>
        ) : frameUrl ? (
          <div style={{ height: '100%', position: 'relative' }}>
            <button style={{ position: 'absolute', top: 8, right: 8, zIndex: 2 }} onClick={() => setCanvasCollapsed(true)}>
              ▶
            </button>
            <iframe
              id="canvas-frame"
              src={frameUrl}
              title="Canvas"
              style={{ border: 'none', width: '100%', height: '100%' }}
              sandbox="allow-scripts allow-same-origin allow-downloads"
              referrerPolicy="no-referrer"
            />
          </div>
        ) : (
          <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}>Starting canvas server…</div>
        )}
      </section>
      </div>

      {settingsOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(0,0,0,0.35)',
            display: 'grid',
            placeItems: 'center'
          }}
          onClick={() => setSettingsOpen(false)}
        >
          <div
            style={{ background: colors.inputBg, border: `1px solid ${colors.border}`, padding: 16, minWidth: 360 }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 style={{ marginTop: 0 }}>Settings</h3>
            <label style={{ display: 'grid', gap: 4, marginBottom: 8 }}>
              Model
              <input value={settings.model} onChange={(e) => setSettings((s) => ({ ...s, model: e.target.value }))} />
            </label>
            <label style={{ display: 'grid', gap: 4, marginBottom: 8 }}>
              System prompt append
              <textarea
                rows={3}
                value={settings.systemPromptAppend}
                onChange={(e) => setSettings((s) => ({ ...s, systemPromptAppend: e.target.value }))}
              />
            </label>
            <label style={{ display: 'flex', gap: 8 }}>
              <input
                type="checkbox"
                checked={settings.skills}
                onChange={(e) => setSettings((s) => ({ ...s, skills: e.target.checked }))}
              />
              Enable skills
            </label>
            <div style={{ marginTop: 12 }}>
              <button onClick={() => setSettingsOpen(false)}>Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
