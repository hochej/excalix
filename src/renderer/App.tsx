import React, { useEffect, useMemo, useState } from 'react';

interface CanvasState {
  port: number;
  authToken: string;
  status: 'starting' | 'ready' | 'error' | 'stopped';
}

export function App(): JSX.Element {
  const [canvas, setCanvas] = useState<CanvasState | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [selection, setSelection] = useState<string[]>([]);
  const [prompt, setPrompt] = useState('');
  const [lastReply, setLastReply] = useState('');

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

  const postTheme = () => {
    const iframe = document.getElementById('canvas-frame') as HTMLIFrameElement | null;
    if (!iframe?.contentWindow || !canvasOrigin) return;
    iframe.contentWindow.postMessage({ type: 'excalix:theme', theme }, canvasOrigin);
  };

  const submitPrompt = async () => {
    if (!prompt.trim()) return;
    const text = prompt;
    setPrompt('');
    const result = await window.excalix.promptAgent(text);
    if (!result?.ok) {
      setLastReply(`Error: ${result?.error || 'Unknown agent failure'}`);
      return;
    }
    const output = typeof result.result === 'string' ? result.result : JSON.stringify(result.result);
    setLastReply(output.slice(0, 2400));
  };

  return (
    <div style={{ display: 'flex', height: '100vh', background: '#0f1117', color: '#d8dbe3' }}>
      <aside style={{ width: 360, borderRight: '1px solid #252838', padding: 14 }}>
        <h2 style={{ marginTop: 0 }}>Excalix</h2>
        <p style={{ opacity: 0.8 }}>Phase 1 foundation: secure iframe + canvas server bridge.</p>
        <div style={{ fontFamily: 'monospace', fontSize: 12, opacity: 0.8, marginBottom: 12 }}>
          <div>status: {canvas?.status ?? 'loading'}</div>
          <div>port: {canvas?.port ?? '-'}</div>
          <div>selection: {selection.length}</div>
        </div>
        <button
          onClick={() => {
            setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
            setTimeout(postTheme, 10);
          }}
        >
          Toggle theme
        </button>

        <div style={{ marginTop: 14, display: 'grid', gap: 8 }}>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ask the agent to update the diagram..."
            rows={4}
            style={{ width: '100%' }}
          />
          <button onClick={() => void submitPrompt()}>Send</button>
          <pre style={{ whiteSpace: 'pre-wrap', maxHeight: 260, overflow: 'auto', fontSize: 12 }}>{lastReply}</pre>
        </div>
      </aside>
      <main style={{ flex: 1 }}>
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
      </main>
    </div>
  );
}
