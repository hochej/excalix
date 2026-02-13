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

export function App(): JSX.Element {
  const [canvas, setCanvas] = useState<CanvasState | null>(fallbackCanvasState);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [prompt, setPrompt] = useState('');
  const [split, setSplit] = useState(35);
  const [dragging, setDragging] = useState(false);
  const [tabs, setTabs] = useState<Tab[]>([{ id: uid(), name: 'Default', docId: 'default' }]);
  const [activeTabId, setActiveTabId] = useState<string>('');

  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveTabId((prev) => prev || tabs[0]!.id);
  }, [tabs]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!dragging) return;
      const pct = Math.max(20, Math.min(55, (e.clientX / window.innerWidth) * 100));
      setSplit(pct);
    };
    const onUp = () => setDragging(false);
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
    const off = window.excalix.onCanvasState((s: CanvasState) => setCanvas(s));
    return off;
  }, []);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages]);

  const activeTab = tabs.find((t) => t.id === activeTabId) || tabs[0];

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
    const text = prompt;
    setPrompt('');
    setMessages((m) => [...m, { id: uid(), role: 'user', text }, { id: uid(), role: 'tool', text: 'Running agent…', status: 'running' }]);

    try {
      const res = await window.excalix.promptAgent(`${text}\n\nActive docId: ${activeTab?.docId || 'default'}`);
      setMessages((m) => [
        ...m.slice(0, -1),
        { id: uid(), role: 'tool', text: res?.ok ? 'Agent done ✓' : `Agent failed ✗`, status: res?.ok ? 'done' : 'error' },
        { id: uid(), role: 'assistant', text: res?.ok ? (typeof res.result === 'string' ? res.result : JSON.stringify(res.result, null, 2)) : String(res?.error || 'Unknown error') }
      ]);
    } catch (e) {
      setMessages((m) => [...m, { id: uid(), role: 'assistant', text: `Error: ${(e as Error).message}` }]);
    }
  };

  return (
    <div style={{ height: '100vh', background: '#0f1117', color: '#d6dbe7', display: 'flex', flexDirection: 'column', paddingTop: 28 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderBottom: '1px solid #22283a' }}>
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setActiveTabId(t.id)}
            style={{ ...baseBtn, background: t.id === activeTabId ? '#1d2740' : '#151b28' }}
          >
            {t.name}
          </button>
        ))}
        <button
          style={baseBtn}
          onClick={() => {
            const next = tabs.length + 1;
            const tab = { id: uid(), name: `Tab ${next}`, docId: `doc-${next}` };
            setTabs((p) => [...p, tab]);
            setActiveTabId(tab.id);
          }}
        >
          +
        </button>
        <div style={{ marginLeft: 'auto', fontSize: 12, opacity: 0.65 }}>
          {canvas ? `connected` : 'starting…'}
        </div>
      </div>

      <div style={{ flex: 1, display: 'flex', minHeight: 0 }}>
        <section style={{ width: `${split}%`, borderRight: '1px solid #22283a', display: 'flex', flexDirection: 'column', minWidth: 280, background: '#0b121f' }}>
          <div ref={listRef} style={{ flex: 1, overflow: 'auto', padding: 14, display: 'grid', gap: 10 }}>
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
              style={{ width: '100%', borderRadius: 10, border: '1px solid #2a3246', background: '#131927', color: '#d6dbe7', padding: 10 }}
            />
            <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
              <button style={baseBtn} onClick={() => void submitPrompt()}>Send</button>
              <button style={baseBtn} onClick={async () => { const r = await window.excalix.saveSession(); if (r?.sessionId) alert(`Saved: ${r.sessionId}`); }}>Save Session</button>
              <button style={baseBtn} onClick={async () => { const r = await window.excalix.exportPng(); alert(r?.ok ? 'PNG exported from canvas service' : 'PNG export failed'); }}>Export PNG</button>
            </div>
          </div>
        </section>

        <div
          onMouseDown={() => setDragging(true)}
          style={{ width: 6, cursor: 'col-resize', background: dragging ? '#335ea8' : '#1d2435' }}
        />

        <section style={{ flex: 1, minWidth: 420 }}>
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
    </div>
  );
}
