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
  toolName?: string;
  status?: 'running' | 'done' | 'error';
};

function uid(): string {
  return Math.random().toString(36).slice(2);
}

export function App(): JSX.Element {
  const [canvas, setCanvas] = useState<CanvasState | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [selection, setSelection] = useState<string[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [prompt, setPrompt] = useState('');

  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    window.excalix.getCanvasState().then(setCanvas);
    const unsubscribe = window.excalix.onCanvasState((state) => setCanvas(state));
    return unsubscribe;
  }, []);

  const canvasOrigin = useMemo(() => {
    if (!canvas?.port) return null;
    return `http://127.0.0.1:${canvas.port}`;
  }, [canvas?.port]);

  const frameUrl = useMemo(() => {
    if (!canvasOrigin || !canvas?.authToken) return '';
    const params = new URLSearchParams({
      docId: 'default',
      token: canvas.authToken,
      embedded: 'true'
    });
    return `${canvasOrigin}/?${params.toString()}`;
  }, [canvasOrigin, canvas?.authToken]);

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

    const composed = selection.length > 0 ? `${prompt}\n\nSelected elements: ${selection.join(', ')}` : prompt;
    const toolId = uid();

    setMessages((prev) => [
      ...prev,
      { id: uid(), role: 'user', text: prompt },
      { id: toolId, role: 'tool', text: 'agent:prompt', toolName: 'agent:prompt', status: 'running' }
    ]);

    setPrompt('');

    const result = await window.excalix.promptAgent(composed);

    setMessages((prev) => {
      const next = prev.map((m) => {
        if (m.id !== toolId) return m;
        return {
          ...m,
          status: (result?.ok ? 'done' : 'error') as 'done' | 'error',
          text: result?.ok ? 'agent:prompt complete' : `agent:prompt failed: ${result?.error || 'unknown'}`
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

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: '35% 65%',
        height: '100vh',
        background: theme === 'dark' ? '#0f1117' : '#fafbfc',
        color: theme === 'dark' ? '#d8dbe3' : '#1a1d27'
      }}
    >
      <section style={{ borderRight: theme === 'dark' ? '1px solid #252838' : '1px solid #e2e5ec', display: 'flex', flexDirection: 'column' }}>
        <header style={{ padding: '10px 12px', borderBottom: theme === 'dark' ? '1px solid #1d2030' : '1px solid #ebeef3' }}>
          <div style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, opacity: 0.8 }}>
            status={canvas?.status ?? 'loading'} port={canvas?.port ?? '-'}
          </div>
        </header>

        <div ref={listRef} style={{ flex: 1, overflow: 'auto', padding: '14px 16px', display: 'grid', gap: 10 }}>
          {messages.length === 0 && (
            <div style={{ opacity: 0.55, textAlign: 'center', marginTop: 40 }}>
              <div style={{ fontSize: 24 }}>✎</div>
              <div>What would you like to draw?</div>
            </div>
          )}

          {messages.map((msg) => {
            if (msg.role === 'tool') {
              return (
                <div key={msg.id} style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, color: '#818da8' }}>
                  <span style={{ marginRight: 8, color: msg.status === 'running' ? '#5b9cf5' : '#3d4455' }}>┊</span>
                  {msg.toolName} {msg.status === 'running' ? '⏳' : msg.status === 'done' ? '✓' : '✗'}
                </div>
              );
            }

            return (
              <div
                key={msg.id}
                style={{
                  fontSize: 14,
                  lineHeight: 1.45,
                  whiteSpace: 'pre-wrap',
                  color:
                    msg.role === 'user'
                      ? theme === 'dark'
                        ? '#e1e4ed'
                        : '#1a1d27'
                      : theme === 'dark'
                        ? '#b4bac8'
                        : '#3d4455'
                }}
              >
                {msg.text}
              </div>
            );
          })}
        </div>

        <footer style={{ borderTop: theme === 'dark' ? '1px solid #1d2030' : '1px solid #ebeef3', padding: 10 }}>
          {selection.length > 0 && (
            <div style={{ marginBottom: 8, fontSize: 12, opacity: 0.8, fontFamily: 'ui-monospace, Menlo, monospace' }}>
              ◆ {selection.length} selected
            </div>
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
            style={{
              width: '100%',
              resize: 'none',
              border: theme === 'dark' ? '1px solid #252838' : '1px solid #dbe0e8',
              background: theme === 'dark' ? '#161822' : '#ffffff',
              color: 'inherit',
              padding: 8,
              fontSize: 14
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
            <button onClick={() => void submitPrompt()}>Send ⌘⏎</button>
            <button
              onClick={() => {
                setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
                setTimeout(postTheme, 10);
              }}
            >
              Theme
            </button>
          </div>
        </footer>
      </section>

      <section>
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
          <div style={{ display: 'grid', placeItems: 'center', height: '100%' }}>Starting canvas server…</div>
        )}
      </section>
    </div>
  );
}
