import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Excalidraw,
  convertToExcalidrawElements,
  CaptureUpdateAction,
  ExcalidrawImperativeAPI,
  exportToBlob,
  exportToSvg
} from '@excalidraw/excalidraw';
import type { ExcalidrawElement } from '@excalidraw/excalidraw/types/element/types';
import { convertMermaidToExcalidraw, DEFAULT_MERMAID_CONFIG } from './utils/mermaidConverter';
import type { MermaidConfig } from '@excalidraw/mermaid-to-excalidraw';

type ExcalidrawAPIRefValue = ExcalidrawImperativeAPI;

interface ServerElement {
  id: string;
  type: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  backgroundColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
  roughness?: number;
  opacity?: number;
  text?: string;
  fontSize?: number;
  fontFamily?: string | number;
  label?: {
    text: string;
  };
  createdAt?: string;
  updatedAt?: string;
  version?: number;
  syncedAt?: string;
  source?: string;
  syncTimestamp?: string;
  boundElements?: any[] | null;
  containerId?: string | null;
  locked?: boolean;
  start?: { id: string };
  end?: { id: string };
  strokeStyle?: string;
  endArrowhead?: string;
  startArrowhead?: string;
}

interface WebSocketMessage {
  type: string;
  element?: ServerElement;
  elements?: ServerElement[];
  elementId?: string;
  count?: number;
  timestamp?: string;
  source?: string;
  mermaidDiagram?: string;
  config?: MermaidConfig;
  requestId?: string;
  format?: 'png' | 'svg';
  background?: boolean;
  scrollToContent?: boolean;
  scrollToElementId?: string;
  zoom?: number;
  offsetX?: number;
  offsetY?: number;
}

interface ApiResponse {
  success: boolean;
  elements?: ServerElement[];
  element?: ServerElement;
  count?: number;
  error?: string;
  message?: string;
}

type SyncStatus = 'idle' | 'syncing' | 'success' | 'error';

const query = new URLSearchParams(window.location.search);
const docId = query.get('docId') || 'default';
const authToken = query.get('token') || '';
const embedded = query.get('embedded') === 'true' || window.parent !== window;
const parentOrigin = (() => {
  const explicit = query.get('parentOrigin');
  if (explicit) return explicit;
  if (document.referrer) {
    try {
      return new URL(document.referrer).origin;
    } catch {
      return null;
    }
  }
  return null;
})();

const cleanElementForExcalidraw = (element: ServerElement): Partial<ExcalidrawElement> => {
  const { createdAt, updatedAt, version, syncedAt, source, syncTimestamp, ...cleanElement } = element;
  return cleanElement;
};

const validateAndFixBindings = (elements: Partial<ExcalidrawElement>[]): Partial<ExcalidrawElement>[] => {
  const elementMap = new Map(elements.map((el) => [el.id!, el]));
  return elements.map((element) => {
    const fixedElement = { ...element };

    if (fixedElement.boundElements) {
      if (Array.isArray(fixedElement.boundElements)) {
        fixedElement.boundElements = fixedElement.boundElements.filter((binding: any) => {
          if (!binding || typeof binding !== 'object') return false;
          if (!binding.id || !binding.type) return false;
          const referencedElement = elementMap.get(binding.id);
          if (!referencedElement) return false;
          if (!['text', 'arrow'].includes(binding.type)) return false;
          return true;
        });

        if (fixedElement.boundElements.length === 0) {
          fixedElement.boundElements = null;
        }
      } else {
        fixedElement.boundElements = null;
      }
    }

    if (fixedElement.containerId) {
      const containerElement = elementMap.get(fixedElement.containerId);
      if (!containerElement) fixedElement.containerId = null;
    }

    return fixedElement;
  });
};

function App(): JSX.Element {
  const [excalidrawAPI, setExcalidrawAPI] = useState<ExcalidrawAPIRefValue | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('idle');
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null);

  const websocketRef = useRef<WebSocket | null>(null);
  const syncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressSyncRef = useRef<boolean>(false);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
    }),
    []
  );

  const apiUrl = (path: string) => `/api/docs/${encodeURIComponent(docId)}${path}`;

  const postToParent = (payload: unknown) => {
    if (!embedded || !window.parent || !parentOrigin) return;
    window.parent.postMessage(payload, parentOrigin);
  };

  const withServerSceneUpdate = (update: () => void) => {
    suppressSyncRef.current = true;
    update();
  };

  const loadExistingElements = async (): Promise<void> => {
    try {
      const response = await fetch(apiUrl('/elements'), {
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {}
      });
      const result: ApiResponse = await response.json();
      if (result.success && result.elements && result.elements.length > 0) {
        const cleanedElements = result.elements.map(cleanElementForExcalidraw);
        const convertedElements = convertToExcalidrawElements(cleanedElements, { regenerateIds: false });
        withServerSceneUpdate(() => {
          excalidrawAPI?.updateScene({
            elements: convertedElements,
            captureUpdate: CaptureUpdateAction.NEVER
          });
        });
        scheduleTextRefresh();
      }
    } catch (error) {
      console.error('Error loading existing elements:', error);
    }
  };

  const syncToBackend = async (): Promise<void> => {
    if (!excalidrawAPI) return;
    setSyncStatus('syncing');

    try {
      const currentElements = excalidrawAPI.getSceneElements();
      const activeElements = currentElements.filter((el) => !el.isDeleted);
      const response = await fetch(apiUrl('/elements/sync'), {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          elements: activeElements,
          timestamp: new Date().toISOString()
        })
      });

      if (response.ok) {
        setSyncStatus('success');
        setLastSyncTime(new Date());
        setTimeout(() => setSyncStatus('idle'), 1200);
      } else {
        setSyncStatus('error');
      }
    } catch (error) {
      setSyncStatus('error');
      console.error('Sync error:', error);
    }
  };

  const handleExcalidrawChange = (elements: readonly ExcalidrawElement[], appState: any): void => {
    if (suppressSyncRef.current) {
      suppressSyncRef.current = false;
      return;
    }

    const selectedIds = Object.keys(appState?.selectedElementIds || {});
    if (selectedIds.length > 0) {
      const typeMap = new Map(elements.map((el) => [el.id, el.type]));
      const types = selectedIds.map((id) => typeMap.get(id)).filter(Boolean);
      postToParent({
        type: 'excalix:selection',
        docId,
        elementIds: selectedIds,
        types
      });
    } else {
      postToParent({ type: 'excalix:selection', docId, elementIds: [], types: [] });
    }

    if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
    syncTimeoutRef.current = setTimeout(() => {
      void syncToBackend();
    }, 500);
  };

  const connectWebSocket = (): void => {
    if (websocketRef.current && websocketRef.current.readyState === WebSocket.OPEN) return;

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}?docId=${encodeURIComponent(docId)}${
      authToken ? `&token=${encodeURIComponent(authToken)}` : ''
    }`;

    websocketRef.current = new WebSocket(wsUrl);

    websocketRef.current.onopen = () => {
      setIsConnected(true);
      if (excalidrawAPI) setTimeout(loadExistingElements, 100);
      postToParent({ type: 'excalix:ready', docId });
    };

    websocketRef.current.onmessage = async (event: MessageEvent) => {
      try {
        const data: WebSocketMessage = JSON.parse(event.data);
        await handleWebSocketMessage(data);
      } catch (error) {
        console.error('Error parsing WebSocket message:', error, event.data);
      }
    };

    websocketRef.current.onclose = (event: CloseEvent) => {
      setIsConnected(false);
      if (event.code !== 1000) setTimeout(connectWebSocket, 1500);
    };

    websocketRef.current.onerror = () => setIsConnected(false);
  };

  // After programmatic scene updates, text elements may have incorrect
  // dimensions because convertToExcalidrawElements measures text before
  // fonts (Virgil) are fully loaded. We fix this by waiting for fonts,
  // then forcing Excalidraw to re-process the scene via loadSceneFonts,
  // which invalidates text element shapes and triggers a re-render.
  const pendingRefreshRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleTextRefresh = () => {
    if (pendingRefreshRef.current) clearTimeout(pendingRefreshRef.current);
    pendingRefreshRef.current = setTimeout(async () => {
      pendingRefreshRef.current = null;
      if (!excalidrawAPI) return;

      // Wait for all fonts (including Virgil/Excalifont) to be ready
      await document.fonts.ready;

      // Re-read elements from scene and re-set them with IMMEDIATELY
      // to force Excalidraw's full update pipeline including text measurement
      const elements = excalidrawAPI.getSceneElements();
      if (elements.length > 0) {
        withServerSceneUpdate(() => {
          excalidrawAPI.updateScene({
            elements: [...elements],
            captureUpdate: CaptureUpdateAction.IMMEDIATELY
          });
        });
      }
    }, 150);
  };

  const handleWebSocketMessage = async (data: WebSocketMessage): Promise<void> => {
    if (!excalidrawAPI) return;

    const currentElements = excalidrawAPI.getSceneElements();

    switch (data.type) {
      case 'initial_elements':
        if (data.elements && data.elements.length > 0) {
          const cleanedElements = data.elements.map(cleanElementForExcalidraw);
          const validatedElements = validateAndFixBindings(cleanedElements);
          const convertedElements = convertToExcalidrawElements(validatedElements, { regenerateIds: false });
          withServerSceneUpdate(() => {
            excalidrawAPI.updateScene({ elements: convertedElements, captureUpdate: CaptureUpdateAction.NEVER });
          });
          scheduleTextRefresh();
        }
        break;

      case 'element_created':
        if (data.element) {
          const cleaned = cleanElementForExcalidraw(data.element);
          const newElement = convertToExcalidrawElements([cleaned], { regenerateIds: false });
          withServerSceneUpdate(() => {
            excalidrawAPI.updateScene({
              elements: [...currentElements, ...newElement],
              captureUpdate: CaptureUpdateAction.NEVER
            });
          });
          scheduleTextRefresh();
        }
        break;

      case 'element_updated':
        if (data.element) {
          const cleaned = cleanElementForExcalidraw(data.element);
          const converted = convertToExcalidrawElements([cleaned], { regenerateIds: false })[0];
          const updatedElements = currentElements.map((el) => (el.id === data.element!.id ? converted : el));
          withServerSceneUpdate(() => {
            excalidrawAPI.updateScene({ elements: updatedElements, captureUpdate: CaptureUpdateAction.NEVER });
          });
          scheduleTextRefresh();
        }
        break;

      case 'element_deleted':
        if (data.elementId) {
          withServerSceneUpdate(() => {
            excalidrawAPI.updateScene({
              elements: currentElements.filter((el) => el.id !== data.elementId),
              captureUpdate: CaptureUpdateAction.NEVER
            });
          });
        }
        break;

      case 'elements_batch_created':
        if (data.elements) {
          const cleanedBatch = data.elements.map(cleanElementForExcalidraw);
          const batchElements = convertToExcalidrawElements(cleanedBatch, { regenerateIds: false });
          withServerSceneUpdate(() => {
            excalidrawAPI.updateScene({
              elements: [...currentElements, ...batchElements],
              captureUpdate: CaptureUpdateAction.NEVER
            });
          });
          scheduleTextRefresh();
        }
        break;

      case 'canvas_cleared':
        withServerSceneUpdate(() => {
          excalidrawAPI.updateScene({ elements: [], captureUpdate: CaptureUpdateAction.NEVER });
        });
        break;

      case 'export_image_request':
        if (!data.requestId) break;
        try {
          const elements = excalidrawAPI.getSceneElements();
          const appState = excalidrawAPI.getAppState();
          const files = excalidrawAPI.getFiles();

          if (data.format === 'svg') {
            const svg = await exportToSvg({
              elements,
              appState: { ...appState, exportBackground: data.background !== false },
              files
            });
            const svgString = new XMLSerializer().serializeToString(svg);
            await fetch(apiUrl('/export/image/result'), {
              method: 'POST',
              headers: authHeaders,
              body: JSON.stringify({ requestId: data.requestId, format: 'svg', data: svgString })
            });
          } else {
            const blob = await exportToBlob({
              elements,
              appState: { ...appState, exportBackground: data.background !== false },
              files,
              mimeType: 'image/png'
            });

            const reader = new FileReader();
            reader.onload = async () => {
              const resultString = reader.result as string;
              const base64 = resultString?.split(',')[1];
              await fetch(apiUrl('/export/image/result'), {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ requestId: data.requestId, format: 'png', data: base64 })
              });
            };
            reader.onerror = async () => {
              await fetch(apiUrl('/export/image/result'), {
                method: 'POST',
                headers: authHeaders,
                body: JSON.stringify({ requestId: data.requestId, error: reader.error?.message || 'FileReader failed' })
              });
            };
            reader.readAsDataURL(blob);
          }
        } catch (error) {
          await fetch(apiUrl('/export/image/result'), {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ requestId: data.requestId, error: (error as Error).message })
          }).catch(() => {});
        }
        break;

      case 'set_viewport':
        if (!data.requestId) break;
        try {
          if (data.scrollToContent) {
            const allElements = excalidrawAPI.getSceneElements();
            if (allElements.length > 0) excalidrawAPI.scrollToContent(allElements, { fitToViewport: true, animate: true });
          } else if (data.scrollToElementId) {
            const target = excalidrawAPI.getSceneElements().find((el) => el.id === data.scrollToElementId);
            if (target) excalidrawAPI.scrollToContent([target], { fitToViewport: false, animate: true });
          } else {
            const appState: any = {};
            if (data.zoom !== undefined) appState.zoom = { value: data.zoom };
            if (data.offsetX !== undefined) appState.scrollX = data.offsetX;
            if (data.offsetY !== undefined) appState.scrollY = data.offsetY;
            if (Object.keys(appState).length > 0) excalidrawAPI.updateScene({ appState });
          }

          await fetch(apiUrl('/viewport/result'), {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ requestId: data.requestId, success: true, message: 'Viewport updated' })
          });
        } catch (error) {
          await fetch(apiUrl('/viewport/result'), {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify({ requestId: data.requestId, error: (error as Error).message })
          }).catch(() => {});
        }
        break;

      case 'mermaid_convert':
        if (data.mermaidDiagram) {
          try {
            const result = await convertMermaidToExcalidraw(data.mermaidDiagram, data.config || DEFAULT_MERMAID_CONFIG);
            if (!result.error && result.elements && result.elements.length > 0) {
              const convertedElements = convertToExcalidrawElements(result.elements, { regenerateIds: false });
              withServerSceneUpdate(() => {
                excalidrawAPI.updateScene({ elements: convertedElements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
              });
              if (result.files) excalidrawAPI.addFiles(Object.values(result.files));
              await syncToBackend();
            }
          } catch (error) {
            console.error('Error converting Mermaid diagram from WebSocket:', error);
          }
        }
        break;

      default:
        break;
    }
  };

  const clearCanvas = async (): Promise<void> => {
    if (!excalidrawAPI) return;
    try {
      await fetch(apiUrl('/elements/clear'), {
        method: 'DELETE',
        headers: authToken ? { Authorization: `Bearer ${authToken}` } : {}
      });
      withServerSceneUpdate(() => {
        excalidrawAPI.updateScene({ elements: [], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
      });
    } catch (error) {
      console.error('Error clearing canvas:', error);
    }
  };

  useEffect(() => {
    connectWebSocket();

    const messageListener = (event: MessageEvent) => {
      if (!parentOrigin || event.origin !== parentOrigin || !excalidrawAPI) return;
      const msg = event.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'excalix:theme' && (msg.theme === 'dark' || msg.theme === 'light')) {
        withServerSceneUpdate(() => {
          excalidrawAPI.updateScene({
            appState: {
              theme: msg.theme,
              viewBackgroundColor: msg.theme === 'dark' ? '#1e1e1e' : '#ffffff'
            }
          });
        });
      }

      if (msg.type === 'excalix:highlight' && Array.isArray(msg.elementIds)) {
        const selectedElementIds = msg.elementIds.reduce((acc: Record<string, boolean>, id: string) => {
          acc[id] = true;
          return acc;
        }, {});

        withServerSceneUpdate(() => {
          excalidrawAPI.updateScene({ appState: { selectedElementIds } as any });
        });

        setTimeout(() => {
          withServerSceneUpdate(() => {
            excalidrawAPI.updateScene({ appState: { selectedElementIds: {} } as any });
          });
        }, 900);
      }
    };

    window.addEventListener('message', messageListener);

    return () => {
      window.removeEventListener('message', messageListener);
      if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
      if (websocketRef.current) websocketRef.current.close();
    };
  }, [excalidrawAPI]);

  useEffect(() => {
    if (excalidrawAPI) {
      void loadExistingElements();
      if (!isConnected) connectWebSocket();
    }
  }, [excalidrawAPI, isConnected]);

  const formatSyncTime = (time: Date | null): string => {
    if (!time) return '';
    return time.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  };

  return (
    <div className="app" style={{ height: '100vh', width: '100vw', display: 'flex', flexDirection: 'column' }}>
      {!embedded && (
        <div
          className="header"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '10px 14px',
            borderBottom: '1px solid #2b2f3a',
            background: '#161a22',
            color: '#d5d9e4',
            fontFamily: 'ui-sans-serif, system-ui'
          }}
        >
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <strong>Excalidraw Canvas</strong>
            <span style={{ opacity: 0.8, fontSize: 12 }}>doc: {docId}</span>
            <span style={{ opacity: 0.8, fontSize: 12 }}>{isConnected ? 'Connected' : 'Disconnected'}</span>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <button onClick={() => void syncToBackend()} disabled={syncStatus === 'syncing'}>
              {syncStatus === 'syncing' ? 'Syncing…' : 'Sync to Backend'}
            </button>
            <button onClick={() => void clearCanvas()}>Clear Canvas</button>
            <span style={{ fontSize: 12, opacity: 0.8 }}>
              {syncStatus === 'success' && 'Synced'}
              {syncStatus === 'error' && 'Sync failed'}
              {syncStatus === 'idle' && lastSyncTime && `Last sync: ${formatSyncTime(lastSyncTime)}`}
            </span>
          </div>
        </div>
      )}

      <div className="canvas-container" style={{ flex: 1 }}>
        <Excalidraw
          excalidrawAPI={(api: ExcalidrawAPIRefValue) => setExcalidrawAPI(api)}
          onChange={handleExcalidrawChange}
          initialData={{
            elements: [],
            appState: {
              theme: 'light',
              viewBackgroundColor: '#ffffff'
            }
          }}
        />
      </div>
    </div>
  );
}

export default App;
