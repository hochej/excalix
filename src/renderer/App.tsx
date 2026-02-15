import React, { useEffect, useMemo, useRef, useState } from 'react';

interface CanvasState {
  port: number;
  authToken: string;
  status: 'starting' | 'ready' | 'error' | 'stopped';
}

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  text: string;
  status?: 'running' | 'done' | 'error';
};

type Tab = { id: string; name: string; docId: string };
type ModelOption = { provider: string; id: string; name: string; key: string };

const q = new URLSearchParams(window.location.search);
const fallbackCanvasState: CanvasState | null = q.get('canvasPort') && q.get('canvasToken')
  ? {
      port: Number(q.get('canvasPort')),
      authToken: q.get('canvasToken') || '',
      status: 'ready'
    }
  : null;

const baseBtn: React.CSSProperties = {
  border: '1px solid #2a3246',
  background: '#151b28',
  color: '#d6dbe7',
  padding: '7px 11px',
  borderRadius: 10,
  fontSize: 12,
  cursor: 'pointer'
};

const uid = () => Math.random().toString(36).slice(2);

function readStringArray(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function App(): JSX.Element {
  const [canvas, setCanvas] = useState<CanvasState | null>(fallbackCanvasState);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [prompt, setPrompt] = useState('');
  const [chatWidth, setChatWidth] = useState<number>(() => Number(localStorage.getItem('excalix.chatWidth') || 420));
  const [dragging, setDragging] = useState(false);
  const [tabs, setTabs] = useState<Tab[]>([{ id: uid(), name: 'Default', docId: 'default' }]);
  const [activeTabId, setActiveTabId] = useState<string>('');
  const [authOpen, setAuthOpen] = useState(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [provider, setProvider] = useState('anthropic');
  const [apiKey, setApiKey] = useState('');
  const [authProviders, setAuthProviders] = useState<string[]>([]);
  const [allModels, setAllModels] = useState<ModelOption[]>([]);
  const [scopedModelKeys, setScopedModelKeys] = useState<string[]>(() => readStringArray('excalix.scopedModels'));
  const [currentModelKey, setCurrentModelKey] = useState<string>('');

  const listRef = useRef<HTMLDivElement | null>(null);
  const splitRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveTabId((prev) => prev || tabs[0]!.id);
  }, [tabs]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragging) return;
      const container = splitRef.current;
      if (!container) return;

      const rect = container.getBoundingClientRect();
      const MIN_CHAT = 260;
      const MIN_CANVAS = 420;
      const DIVIDER = 8;
      const maxChat = Math.max(MIN_CHAT, rect.width - MIN_CANVAS - DIVIDER);
      const next = Math.max(MIN_CHAT, Math.min(maxChat, e.clientX - rect.left));
      setChatWidth(next);
      localStorage.setItem('excalix.chatWidth', String(Math.round(next)));
    };

    const onUp = () => {
      setDragging(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [dragging]);

  useEffect(() => {
    if (!window.excalix) return;
    window.excalix.getCanvasState().then((s: CanvasState) => setCanvas(s)).catch(() => {});
    window.excalix.getAuthStatus().then((s: any) => setAuthProviders(s?.configuredProviders || [])).catch(() => {});
    window.excalix.listModels().then((r: any) => {
      const models = (r?.models || []) as ModelOption[];
      setAllModels(models);
      if (models.length > 0 && scopedModelKeys.length === 0) {
        const defaults = models.slice(0, 6).map((m) => m.key);
        setScopedModelKeys(defaults);
        localStorage.setItem('excalix.scopedModels', JSON.stringify(defaults));
      }
    }).catch(() => {});
    window.excalix.getCurrentModel().then((r: any) => {
      if (r?.model?.key) setCurrentModelKey(r.model.key);
    }).catch(() => {});

    const off = window.excalix.onCanvasState((s: CanvasState) => setCanvas(s));
    return off;
  }, []);

  useEffect(() => {
    const clampWidth = () => {
      const container = splitRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const MIN_CHAT = 260;
      const MIN_CANVAS = 420;
      const DIVIDER = 8;
      const maxChat = Math.max(MIN_CHAT, rect.width - MIN_CANVAS - DIVIDER);
      setChatWidth((w) => Math.max(MIN_CHAT, Math.min(maxChat, w)));
    };

    clampWidth();
    window.addEventListener('resize', clampWidth);
    return () => window.removeEventListener('resize', clampWidth);
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages]);

  useEffect(() => {
    localStorage.setItem('excalix.scopedModels', JSON.stringify(scopedModelKeys));
  }, [scopedModelKeys]);

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];

  const scopedModels = useMemo(() => {
    if (allModels.length === 0) return [];
    if (scopedModelKeys.length === 0) return allModels.slice(0, 8);
    const byKey = new Map(allModels.map((m) => [m.key, m]));
    return scopedModelKeys.map((k) => byKey.get(k)).filter(Boolean) as ModelOption[];
  }, [allModels, scopedModelKeys]);

  useEffect(() => {
    const pool = scopedModels.length > 0 ? scopedModels : allModels;
    if (!currentModelKey && pool.length > 0) {
      setCurrentModelKey(pool[0]!.key);
    }
  }, [allModels, scopedModels, currentModelKey]);

  const frameUrl = useMemo(() => {
    if (!canvas || !activeTab) return '';
    const params = new URLSearchParams({
      docId: activeTab.docId,
      token: canvas.authToken,
      embedded: 'true'
    });
    return `http://127.0.0.1:${canvas.port}/?${params.toString()}`;
  }, [canvas, activeTab]);

  const submitPrompt = async () => {
    if (!prompt.trim()) return;
    const text = prompt.trim();
    setPrompt('');
    setMessages((m) => [...m, { id: uid(), role: 'user', text }, { id: uid(), role: 'tool', text: 'Running agent…', status: 'running' }]);

    try {
      const res = await window.excalix.promptAgent(`${text}\n\nActive docId: ${activeTab?.docId || 'default'}`);
      setMessages((m) => {
        const raw = res?.ok
          ? (typeof res.result === 'string' ? res.result : JSON.stringify(res.result, null, 2))
          : String(res?.error || 'Unknown error');
        const cleaned = String(raw).replace(/\n{3,}/g, '\n\n').trim();

        return [
          ...m.slice(0, -1),
          { id: uid(), role: 'tool', text: res?.ok ? 'Agent done ✓' : `Agent failed ✗`, status: res?.ok ? 'done' : 'error' },
          { id: uid(), role: 'assistant', text: cleaned }
        ];
      });
    } catch (e) {
      setMessages((m) => [...m, { id: uid(), role: 'assistant', text: `Error: ${(e as Error).message}` }]);
    }
  };

  return (
    <div style={{ height: '100vh', background: '#0f1117', color: '#d6dbe7', display: 'flex', flexDirection: 'column', boxSizing: 'border-box', overflow: 'hidden' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px 8px 76px', borderBottom: '1px solid #22283a', minHeight: 42, boxSizing: 'border-box', ['WebkitAppRegion' as any]: 'drag' }}>
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTabId(t.id)}
            style={{ ...baseBtn, background: t.id === activeTabId ? '#1d2740' : '#151b28', ['WebkitAppRegion' as any]: 'no-drag' }}
          >
            {t.name}
          </button>
        ))}
        <button
          style={{ ...baseBtn, ['WebkitAppRegion' as any]: 'no-drag' }}
          onClick={() => {
            const next = tabs.length + 1;
            const tab = { id: uid(), name: `Tab ${next}`, docId: `doc-${next}` };
            setTabs((p) => [...p, tab]);
            setActiveTabId(tab.id);
          }}
        >
          +
        </button>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8, ['WebkitAppRegion' as any]: 'no-drag' }}>
          <span style={{ fontSize: 12, opacity: 0.65 }}>{canvas ? `connected` : 'starting…'}</span>
          <button style={baseBtn} onClick={() => setModelsOpen(true)}>Models</button>
          <button style={baseBtn} onClick={() => setAuthOpen(true)}>Auth</button>
        </div>
      </div>

      <div ref={splitRef} style={{ flex: 1, display: 'flex', minHeight: 0, minWidth: 0, width: '100%' }}>
        <section
          style={{
            flex: '0 0 auto',
            width: chatWidth,
            borderRight: '1px solid #22283a',
            display: 'flex',
            flexDirection: 'column',
            minWidth: 260,
            background: '#0b121f',
            overflow: 'hidden'
          }}
        >
          <div ref={listRef} style={{ flex: 1, overflow: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'stretch' }}>
            {messages.length === 0 && (
              <div style={{ opacity: 0.78, textAlign: 'center', marginTop: 40 }}>
                <div style={{ marginBottom: 8 }}>✎ What would you like to draw?</div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
                  {['architecture', 'flowchart', 'ER diagram'].map((s) => (
                    <button key={s} style={baseBtn} onClick={() => setPrompt(`Create a ${s} for ...`)}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => (
              <div
                key={m.id}
                style={{
                  whiteSpace: 'pre-wrap',
                  lineHeight: 1.35,
                  fontFamily: m.role === 'tool' ? 'ui-monospace, Menlo, monospace' : 'system-ui',
                  fontSize: m.role === 'tool' ? 12 : 14,
                  color: m.role === 'user' ? '#e6ebf6' : m.role === 'assistant' ? '#b7bfce' : '#8a96ad'
                }}
              >
                {m.role === 'tool' ? `┊ ${m.text}` : m.text}
              </div>
            ))}
          </div>

          <div style={{ borderTop: '1px solid #22283a', padding: 10 }}>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={4}
              placeholder="Type a message…"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void submitPrompt();
                }
              }}
              style={{ width: '100%', boxSizing: 'border-box', borderRadius: 10, border: '1px solid #2a3246', background: '#131927', color: '#d6dbe7', padding: 10 }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <button style={baseBtn} onClick={() => void submitPrompt()}>Send</button>
              <button style={baseBtn} onClick={async () => { const r = await window.excalix.saveSession(); if (r?.sessionId) alert(`Saved: ${r.sessionId}`); }}>Save Session</button>
              <button style={baseBtn} onClick={async () => { const r = await window.excalix.exportPng(); alert(r?.ok ? 'PNG exported from canvas service' : 'PNG export failed'); }}>Export PNG</button>

              <div style={{ marginLeft: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                <span style={{ fontSize: 11, opacity: 0.7 }}>Model</span>
                <select
                  value={currentModelKey}
                  onChange={async (e) => {
                    const key = e.target.value;
                    setCurrentModelKey(key);
                    const [provider, ...rest] = key.split(':');
                    const modelId = rest.join(':');
                    if (provider && modelId) {
                      const res = await window.excalix.setModel(provider, modelId);
                      if (!res?.ok) alert(res?.error || 'Failed to switch model');
                    }
                  }}
                  style={{
                    background: '#131927',
                    color: '#d6dbe7',
                    border: '1px solid #2a3246',
                    borderRadius: 8,
                    padding: '6px 8px',
                    minWidth: 220
                  }}
                >
                  {(scopedModels.length > 0 ? scopedModels : allModels).length === 0 && (
                    <option value="">No models available</option>
                  )}
                  {(scopedModels.length > 0 ? scopedModels : allModels).map((m) => (
                    <option key={m.key} value={m.key}>{m.name} · {m.provider}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>
        </section>

        <div
          onMouseDown={() => {
            setDragging(true);
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';
          }}
          style={{
            width: 8,
            cursor: 'col-resize',
            background: dragging ? '#335ea8' : '#1d2435',
            boxShadow: dragging ? 'inset 0 0 0 1px #5b9cf5' : 'none'
          }}
        />

        <section style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
          {frameUrl ? (
            <iframe
              id="canvas-frame"
              src={frameUrl}
              title="Canvas"
              style={{ border: 'none', width: '100%', height: '100%' }}
              sandbox="allow-scripts allow-same-origin allow-downloads"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div style={{ display: 'grid', placeItems: 'center', height: '100%', opacity: 0.7 }}>Canvas unavailable</div>
          )}
        </section>
      </div>

      {modelsOpen && (
        <div
          onClick={() => setModelsOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(3,7,12,0.6)', display: 'grid', placeItems: 'center' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: 520, maxHeight: '70vh', overflow: 'auto', background: '#0f1726', border: '1px solid #2a3246', borderRadius: 12, padding: 14 }}
          >
            <h3 style={{ marginTop: 0, marginBottom: 10 }}>Model Scope</h3>
            <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 10 }}>
              Select a small preselection shown in the bottom-right model selector.
            </div>
            <div style={{ display: 'grid', gap: 6 }}>
              {allModels.map((m) => {
                const checked = scopedModelKeys.includes(m.key);
                return (
                  <label key={m.key} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        setScopedModelKeys((prev) => {
                          if (e.target.checked) return [...new Set([...prev, m.key])];
                          return prev.filter((k) => k !== m.key);
                        });
                      }}
                    />
                    <span>{m.name}</span>
                    <span style={{ opacity: 0.65 }}>· {m.provider}</span>
                  </label>
                );
              })}
            </div>
            <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between' }}>
              <button style={baseBtn} onClick={() => setScopedModelKeys(allModels.slice(0, 6).map((m) => m.key))}>Reset</button>
              <button style={baseBtn} onClick={() => setModelsOpen(false)}>Done</button>
            </div>
          </div>
        </div>
      )}

      {authOpen && (
        <div
          onClick={() => setAuthOpen(false)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(3,7,12,0.6)', display: 'grid', placeItems: 'center' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: 420, background: '#0f1726', border: '1px solid #2a3246', borderRadius: 12, padding: 14 }}
          >
            <h3 style={{ marginTop: 0, marginBottom: 10 }}>Agent Auth</h3>
            <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 10 }}>
              Configured providers: {authProviders.length ? authProviders.join(', ') : 'none'}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
              <span style={{ fontSize: 12, opacity: 0.75 }}>Use pi OAuth creds</span>
              <button
                style={baseBtn}
                onClick={async () => {
                  await window.excalix.importPiAuth();
                  const next = await window.excalix.getAuthStatus();
                  setAuthProviders(next?.configuredProviders || []);
                  const modelResult = await window.excalix.listModels();
                  setAllModels(modelResult?.models || []);
                }}
              >
                Import from ~/.pi
              </button>
            </div>
            <label style={{ display: 'block', fontSize: 12, marginBottom: 6 }}>Provider</label>
            <input value={provider} onChange={(e) => setProvider(e.target.value)} style={{ width: '100%', marginBottom: 10 }} />
            <label style={{ display: 'block', fontSize: 12, marginBottom: 6 }}>API key</label>
            <input value={apiKey} onChange={(e) => setApiKey(e.target.value)} style={{ width: '100%', marginBottom: 12 }} />
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button style={baseBtn} onClick={() => setAuthOpen(false)}>Cancel</button>
              <button
                style={baseBtn}
                onClick={async () => {
                  const res = await window.excalix.setApiKey(provider, apiKey);
                  if (res?.ok) {
                    const next = await window.excalix.getAuthStatus();
                    setAuthProviders(next?.configuredProviders || []);
                    const modelResult = await window.excalix.listModels();
                    setAllModels(modelResult?.models || []);
                    setApiKey('');
                    setAuthOpen(false);
                  } else {
                    alert(res?.error || 'Failed to save API key');
                  }
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
