import express, { Request, Response, NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { randomUUID } from 'crypto';
import logger from './utils/logger.js';
import {
  generateId,
  EXCALIDRAW_ELEMENT_TYPES,
  ServerElement,
  ExcalidrawElementType,
  WebSocketMessage,
  ElementCreatedMessage,
  ElementUpdatedMessage,
  ElementDeletedMessage,
  BatchCreatedMessage,
  SyncStatusMessage,
  InitialElementsMessage,
  Snapshot
} from './types.js';
import { z } from 'zod';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = createServer(app);
const wss = new WebSocketServer({ server });

const HOST = process.env.HOST || '127.0.0.1';
const PORT = parseInt(process.env.PORT || '3000', 10);
const DEFAULT_DOC_ID = process.env.DEFAULT_DOC_ID || 'default';
const AUTH_TOKEN = process.env.CANVAS_AUTH_TOKEN || randomUUID();
const allowedOrigins = (process.env.CANVAS_ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

interface DocumentState {
  elements: Map<string, ServerElement>;
  snapshots: Map<string, Snapshot>;
  clients: Set<WebSocket>;
}

interface WsClientMeta {
  ws: WebSocket;
  docId: string;
}

const documents = new Map<string, DocumentState>();
const wsClientMeta = new Map<WebSocket, WsClientMeta>();

function getDocumentState(docId: string): DocumentState {
  const normalizedDocId = docId || DEFAULT_DOC_ID;
  const existing = documents.get(normalizedDocId);
  if (existing) return existing;

  const state: DocumentState = {
    elements: new Map<string, ServerElement>(),
    snapshots: new Map<string, Snapshot>(),
    clients: new Set<WebSocket>()
  };
  documents.set(normalizedDocId, state);
  return state;
}

function getTokenFromRequest(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice('Bearer '.length).trim();
  }

  const queryToken = req.query.token;
  if (typeof queryToken === 'string') return queryToken;

  return undefined;
}

function authMiddleware(req: Request, res: Response, next: NextFunction): void {
  const token = getTokenFromRequest(req);
  if (token !== AUTH_TOKEN) {
    res.status(401).json({ success: false, error: 'Unauthorized' });
    return;
  }
  next();
}

function corsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = req.headers.origin;
  if (!origin) {
    next();
    return;
  }

  if (allowedOrigins.length === 0 || allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
    return;
  }

  res.status(403).json({ success: false, error: 'Origin not allowed' });
}

app.use(corsMiddleware);
app.use(express.json({ limit: '10mb' }));

const staticDir = path.join(__dirname, '../dist');
app.use(express.static(staticDir));
app.use(express.static(path.join(__dirname, '../dist/frontend')));

function broadcastToDoc(docId: string, message: WebSocketMessage): void {
  const state = getDocumentState(docId);
  const payload = JSON.stringify(message);
  state.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}

function getDocIdFromWsRequest(reqUrl: string | undefined): string {
  const parsed = new URL(reqUrl || '/', `http://${HOST}:${PORT}`);
  return parsed.searchParams.get('docId') || DEFAULT_DOC_ID;
}

function getWsToken(reqUrl: string | undefined): string | null {
  const parsed = new URL(reqUrl || '/', `http://${HOST}:${PORT}`);
  return parsed.searchParams.get('token');
}

wss.on('connection', (ws: WebSocket, req) => {
  const docId = getDocIdFromWsRequest(req.url);
  const token = getWsToken(req.url);

  if (token !== AUTH_TOKEN) {
    ws.close(1008, 'Unauthorized');
    return;
  }

  const state = getDocumentState(docId);
  state.clients.add(ws);
  wsClientMeta.set(ws, { ws, docId });

  const initialMessage: InitialElementsMessage = {
    type: 'initial_elements',
    elements: Array.from(state.elements.values())
  };
  ws.send(JSON.stringify(initialMessage));

  const syncMessage: SyncStatusMessage = {
    type: 'sync_status',
    elementCount: state.elements.size,
    timestamp: new Date().toISOString()
  };
  ws.send(JSON.stringify(syncMessage));

  ws.on('close', () => {
    const clientState = wsClientMeta.get(ws);
    if (clientState) {
      getDocumentState(clientState.docId).clients.delete(ws);
      wsClientMeta.delete(ws);
    }
  });

  ws.on('error', (error) => {
    logger.error('WebSocket error:', error);
    const clientState = wsClientMeta.get(ws);
    if (clientState) {
      getDocumentState(clientState.docId).clients.delete(ws);
      wsClientMeta.delete(ws);
    }
  });
});

const CreateElementSchema = z.object({
  id: z.string().optional(),
  type: z.enum(Object.values(EXCALIDRAW_ELEMENT_TYPES) as [ExcalidrawElementType, ...ExcalidrawElementType[]]),
  x: z.number(),
  y: z.number(),
  width: z.number().optional(),
  height: z.number().optional(),
  backgroundColor: z.string().optional(),
  strokeColor: z.string().optional(),
  strokeWidth: z.number().optional(),
  strokeStyle: z.string().optional(),
  roughness: z.number().optional(),
  opacity: z.number().optional(),
  text: z.string().optional(),
  label: z.object({ text: z.string() }).optional(),
  fontSize: z.number().optional(),
  fontFamily: z.string().optional(),
  groupIds: z.array(z.string()).optional(),
  locked: z.boolean().optional(),
  roundness: z.object({ type: z.number(), value: z.number().optional() }).nullable().optional(),
  fillStyle: z.string().optional(),
  points: z.any().optional(),
  start: z.object({ id: z.string() }).optional(),
  end: z.object({ id: z.string() }).optional(),
  startArrowhead: z.string().nullable().optional(),
  endArrowhead: z.string().nullable().optional(),
  elbowed: z.boolean().optional()
});

const UpdateElementSchema = z.object({
  id: z.string(),
  type: z.enum(Object.values(EXCALIDRAW_ELEMENT_TYPES) as [ExcalidrawElementType, ...ExcalidrawElementType[]]).optional(),
  x: z.number().optional(),
  y: z.number().optional(),
  width: z.number().optional(),
  height: z.number().optional(),
  backgroundColor: z.string().optional(),
  strokeColor: z.string().optional(),
  strokeWidth: z.number().optional(),
  strokeStyle: z.string().optional(),
  roughness: z.number().optional(),
  opacity: z.number().optional(),
  text: z.string().optional(),
  label: z.object({ text: z.string() }).optional(),
  fontSize: z.number().optional(),
  fontFamily: z.string().optional(),
  groupIds: z.array(z.string()).optional(),
  locked: z.boolean().optional(),
  roundness: z.object({ type: z.number(), value: z.number().optional() }).nullable().optional(),
  fillStyle: z.string().optional(),
  points: z.any().optional(),
  start: z.object({ id: z.string() }).optional(),
  end: z.object({ id: z.string() }).optional(),
  startArrowhead: z.string().nullable().optional(),
  endArrowhead: z.string().nullable().optional(),
  elbowed: z.boolean().optional()
});

function computeEdgePoint(el: ServerElement, targetCenterX: number, targetCenterY: number): { x: number; y: number } {
  const cx = el.x + (el.width || 0) / 2;
  const cy = el.y + (el.height || 0) / 2;
  const dx = targetCenterX - cx;
  const dy = targetCenterY - cy;

  if (el.type === 'diamond') {
    const hw = (el.width || 0) / 2;
    const hh = (el.height || 0) / 2;
    if (dx === 0 && dy === 0) return { x: cx, y: cy + hh };
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);
    const scale = absDx / hw + absDy / hh > 0 ? 1 / (absDx / hw + absDy / hh) : 1;
    return { x: cx + dx * scale, y: cy + dy * scale };
  }

  if (el.type === 'ellipse') {
    const a = (el.width || 0) / 2;
    const b = (el.height || 0) / 2;
    if (dx === 0 && dy === 0) return { x: cx, y: cy + b };
    const angle = Math.atan2(dy, dx);
    return { x: cx + a * Math.cos(angle), y: cy + b * Math.sin(angle) };
  }

  const hw = (el.width || 0) / 2;
  const hh = (el.height || 0) / 2;
  if (dx === 0 && dy === 0) return { x: cx, y: cy + hh };
  const angle = Math.atan2(dy, dx);
  const tanA = Math.tan(angle);
  if (Math.abs(tanA * hw) <= hh) {
    const signX = dx >= 0 ? 1 : -1;
    return { x: cx + signX * hw, y: cy + signX * hw * tanA };
  }
  const signY = dy >= 0 ? 1 : -1;
  return { x: cx + signY * hh / tanA, y: cy + signY * hh };
}

function resolveArrowBindings(state: DocumentState, batchElements: ServerElement[]): void {
  const elementMap = new Map<string, ServerElement>();
  batchElements.forEach((el) => elementMap.set(el.id, el));
  state.elements.forEach((el, id) => {
    if (!elementMap.has(id)) elementMap.set(id, el);
  });

  for (const el of batchElements) {
    if (el.type !== 'arrow' && el.type !== 'line') continue;

    const startRef = (el as any).start as { id: string } | undefined;
    const endRef = (el as any).end as { id: string } | undefined;
    if (!startRef && !endRef) continue;

    const startEl = startRef ? elementMap.get(startRef.id) : undefined;
    const endEl = endRef ? elementMap.get(endRef.id) : undefined;

    const startCenter = startEl
      ? { x: startEl.x + (startEl.width || 0) / 2, y: startEl.y + (startEl.height || 0) / 2 }
      : { x: el.x, y: el.y };

    const endCenter = endEl
      ? { x: endEl.x + (endEl.width || 0) / 2, y: endEl.y + (endEl.height || 0) / 2 }
      : { x: el.x + 100, y: el.y };

    const GAP = 8;
    const startPt = startEl ? computeEdgePoint(startEl, endCenter.x, endCenter.y) : startCenter;
    const endPt = endEl ? computeEdgePoint(endEl, startCenter.x, startCenter.y) : endCenter;

    const startDx = endPt.x - startPt.x;
    const startDy = endPt.y - startPt.y;
    const startDist = Math.sqrt(startDx * startDx + startDy * startDy) || 1;

    const endDx = startPt.x - endPt.x;
    const endDy = startPt.y - endPt.y;
    const endDist = Math.sqrt(endDx * endDx + endDy * endDy) || 1;

    const finalStart = {
      x: startPt.x + (startDx / startDist) * GAP,
      y: startPt.y + (startDy / startDist) * GAP
    };
    const finalEnd = {
      x: endPt.x + (endDx / endDist) * GAP,
      y: endPt.y + (endDy / endDist) * GAP
    };

    el.x = finalStart.x;
    el.y = finalStart.y;
    (el as any).points = [[0, 0], [finalEnd.x - finalStart.x, finalEnd.y - finalStart.y]];

    delete (el as any).start;
    delete (el as any).end;

    if (startEl) {
      (el as any).startBinding = {
        elementId: startEl.id,
        focus: 0,
        gap: GAP
      };
    }
    if (endEl) {
      (el as any).endBinding = {
        elementId: endEl.id,
        focus: 0,
        gap: GAP
      };
    }
  }
}

interface PendingExport {
  docId: string;
  resolve: (data: { format: string; data: string }) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

interface PendingViewport {
  docId: string;
  resolve: (data: { success: boolean; message: string }) => void;
  reject: (error: Error) => void;
  timeout: ReturnType<typeof setTimeout>;
}

const pendingExports = new Map<string, PendingExport>();
const pendingViewports = new Map<string, PendingViewport>();

function docIdFromRequest(req: Request, fallback: string = DEFAULT_DOC_ID): string {
  const reqDocId = req.params.docId;
  if (typeof reqDocId === 'string' && reqDocId.trim()) return reqDocId;
  return fallback;
}

function createApiRouter(resolveDocId: (req: Request) => string): express.Router {
  const router = express.Router({ mergeParams: true });

  router.get('/elements', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const elementsArray = Array.from(state.elements.values());
      res.json({ success: true, elements: elementsArray, count: elementsArray.length });
    } catch (error) {
      logger.error('Error fetching elements:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.post('/elements', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const params = CreateElementSchema.parse(req.body);
      const id = params.id || generateId();
      const element: ServerElement = {
        id,
        ...params,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        version: 1
      };
      state.elements.set(id, element);
      const message: ElementCreatedMessage = { type: 'element_created', element };
      broadcastToDoc(docId, message);
      res.json({ success: true, element });
    } catch (error) {
      logger.error('Error creating element:', error);
      res.status(400).json({ success: false, error: (error as Error).message });
    }
  });

  router.put('/elements/:id', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const id = req.params.id;
      const updates = UpdateElementSchema.parse({ id, ...req.body });

      if (!id) {
        res.status(400).json({ success: false, error: 'Element ID is required' });
        return;
      }

      const existingElement = state.elements.get(id);
      if (!existingElement) {
        res.status(404).json({ success: false, error: `Element with ID ${id} not found` });
        return;
      }

      const updatedElement: ServerElement = {
        ...existingElement,
        ...updates,
        updatedAt: new Date().toISOString(),
        version: (existingElement.version || 0) + 1
      };

      state.elements.set(id, updatedElement);
      const message: ElementUpdatedMessage = { type: 'element_updated', element: updatedElement };
      broadcastToDoc(docId, message);
      res.json({ success: true, element: updatedElement });
    } catch (error) {
      logger.error('Error updating element:', error);
      res.status(400).json({ success: false, error: (error as Error).message });
    }
  });

  router.delete('/elements/clear', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const count = state.elements.size;
      state.elements.clear();
      broadcastToDoc(docId, { type: 'canvas_cleared', timestamp: new Date().toISOString() });
      res.json({ success: true, message: `Cleared ${count} elements`, count });
    } catch (error) {
      logger.error('Error clearing canvas:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.delete('/elements/:id', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const id = req.params.id;
      if (!id) {
        res.status(400).json({ success: false, error: 'Element ID is required' });
        return;
      }
      if (!state.elements.has(id)) {
        res.status(404).json({ success: false, error: `Element with ID ${id} not found` });
        return;
      }
      state.elements.delete(id);
      const message: ElementDeletedMessage = { type: 'element_deleted', elementId: id };
      broadcastToDoc(docId, message);
      res.json({ success: true, message: `Element ${id} deleted successfully` });
    } catch (error) {
      logger.error('Error deleting element:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.get('/elements/search', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const { type, ...filters } = req.query;
      let results = Array.from(state.elements.values());
      if (type && typeof type === 'string') {
        results = results.filter((element) => element.type === type);
      }
      if (Object.keys(filters).length > 0) {
        results = results.filter((element) => {
          return Object.entries(filters).every(([key, value]) => {
            return (element as any)[key] === value;
          });
        });
      }
      res.json({ success: true, elements: results, count: results.length });
    } catch (error) {
      logger.error('Error querying elements:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.get('/elements/:id', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const id = req.params.id;
      if (!id) {
        res.status(400).json({ success: false, error: 'Element ID is required' });
        return;
      }
      const element = state.elements.get(id);
      if (!element) {
        res.status(404).json({ success: false, error: `Element with ID ${id} not found` });
        return;
      }
      res.json({ success: true, element });
    } catch (error) {
      logger.error('Error fetching element:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.post('/elements/batch', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const { elements: elementsToCreate } = req.body;
      if (!Array.isArray(elementsToCreate)) {
        res.status(400).json({ success: false, error: 'Expected an array of elements' });
        return;
      }

      const createdElements: ServerElement[] = [];
      elementsToCreate.forEach((elementData: unknown) => {
        const params = CreateElementSchema.parse(elementData);
        const id = params.id || generateId();
        const element: ServerElement = {
          id,
          ...params,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          version: 1
        };
        createdElements.push(element);
      });

      resolveArrowBindings(state, createdElements);
      createdElements.forEach((el) => state.elements.set(el.id, el));

      const message: BatchCreatedMessage = { type: 'elements_batch_created', elements: createdElements };
      broadcastToDoc(docId, message);

      res.json({ success: true, elements: createdElements, count: createdElements.length });
    } catch (error) {
      logger.error('Error batch creating elements:', error);
      res.status(400).json({ success: false, error: (error as Error).message });
    }
  });

  router.post('/elements/from-mermaid', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const { mermaidDiagram, config } = req.body;
      if (!mermaidDiagram || typeof mermaidDiagram !== 'string') {
        res.status(400).json({ success: false, error: 'Mermaid diagram definition is required' });
        return;
      }
      broadcastToDoc(docId, {
        type: 'mermaid_convert',
        mermaidDiagram,
        config: config || {},
        timestamp: new Date().toISOString()
      });
      res.json({
        success: true,
        mermaidDiagram,
        config: config || {},
        message: 'Mermaid diagram sent to frontend for conversion.'
      });
    } catch (error) {
      logger.error('Error processing Mermaid diagram:', error);
      res.status(400).json({ success: false, error: (error as Error).message });
    }
  });

  router.post('/elements/sync', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const { elements: frontendElements, timestamp } = req.body;
      if (!Array.isArray(frontendElements)) {
        res.status(400).json({ success: false, error: 'Expected elements to be an array' });
        return;
      }

      const beforeCount = state.elements.size;
      state.elements.clear();

      let successCount = 0;
      frontendElements.forEach((element: any) => {
        const elementId = element.id || generateId();
        const processedElement: ServerElement = {
          ...element,
          id: elementId,
          syncedAt: new Date().toISOString(),
          source: 'frontend_sync',
          syncTimestamp: timestamp,
          version: 1
        };
        state.elements.set(elementId, processedElement);
        successCount += 1;
      });

      broadcastToDoc(docId, {
        type: 'elements_synced',
        count: successCount,
        timestamp: new Date().toISOString(),
        source: 'auto_sync'
      });

      res.json({
        success: true,
        message: `Successfully synced ${successCount} elements`,
        count: successCount,
        syncedAt: new Date().toISOString(),
        beforeCount,
        afterCount: state.elements.size
      });
    } catch (error) {
      logger.error('Sync error:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.post('/export/image', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const { format, background } = req.body;

      if (!format || !['png', 'svg'].includes(format)) {
        res.status(400).json({ success: false, error: 'format must be "png" or "svg"' });
        return;
      }

      if (state.clients.size === 0) {
        res.status(503).json({ success: false, error: 'No frontend client connected for this document.' });
        return;
      }

      const requestId = generateId();
      const exportPromise = new Promise<{ format: string; data: string }>((resolve, reject) => {
        const timeout = setTimeout(() => {
          pendingExports.delete(requestId);
          reject(new Error('Export timed out after 30 seconds'));
        }, 30000);
        pendingExports.set(requestId, { docId, resolve, reject, timeout });
      });

      broadcastToDoc(docId, {
        type: 'export_image_request',
        requestId,
        format,
        background: background ?? true
      });

      exportPromise
        .then((result) => {
          res.json({ success: true, format: result.format, data: result.data });
        })
        .catch((error) => {
          res.status(500).json({ success: false, error: (error as Error).message });
        });
    } catch (error) {
      logger.error('Error initiating image export:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.post('/export/image/result', (req, res) => {
    try {
      const { requestId, format, data, error } = req.body;
      if (!requestId) {
        res.status(400).json({ success: false, error: 'requestId is required' });
        return;
      }

      const pending = pendingExports.get(requestId);
      if (!pending) {
        res.json({ success: true });
        return;
      }

      const docId = resolveDocId(req);
      if (pending.docId !== docId) {
        res.status(400).json({ success: false, error: 'Doc mismatch for requestId' });
        return;
      }

      if (error) {
        logger.warn(`Export error from client (requestId=${requestId}): ${error}`);
        res.json({ success: true });
        return;
      }

      clearTimeout(pending.timeout);
      pendingExports.delete(requestId);
      pending.resolve({ format, data });
      res.json({ success: true });
    } catch (error) {
      logger.error('Error processing export result:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.post('/viewport', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const { scrollToContent, scrollToElementId, zoom, offsetX, offsetY } = req.body;

      if (state.clients.size === 0) {
        res.status(503).json({ success: false, error: 'No frontend client connected for this document.' });
        return;
      }

      const requestId = generateId();
      const viewportPromise = new Promise<{ success: boolean; message: string }>((resolve, reject) => {
        const timeout = setTimeout(() => {
          pendingViewports.delete(requestId);
          reject(new Error('Viewport request timed out after 10 seconds'));
        }, 10000);
        pendingViewports.set(requestId, { docId, resolve, reject, timeout });
      });

      broadcastToDoc(docId, {
        type: 'set_viewport',
        requestId,
        scrollToContent,
        scrollToElementId,
        zoom,
        offsetX,
        offsetY
      });

      viewportPromise
        .then((result) => res.json(result))
        .catch((error) => res.status(500).json({ success: false, error: (error as Error).message }));
    } catch (error) {
      logger.error('Error initiating viewport change:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.post('/viewport/result', (req, res) => {
    try {
      const { requestId, message, error } = req.body;
      if (!requestId) {
        res.status(400).json({ success: false, error: 'requestId is required' });
        return;
      }

      const pending = pendingViewports.get(requestId);
      if (!pending) {
        res.json({ success: true });
        return;
      }

      const docId = resolveDocId(req);
      if (pending.docId !== docId) {
        res.status(400).json({ success: false, error: 'Doc mismatch for requestId' });
        return;
      }

      clearTimeout(pending.timeout);
      pendingViewports.delete(requestId);
      if (error) {
        pending.resolve({ success: false, message: error });
      } else {
        pending.resolve({ success: true, message: message || 'Viewport updated' });
      }
      res.json({ success: true });
    } catch (error) {
      logger.error('Error processing viewport result:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.post('/snapshots', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const { name } = req.body;
      if (!name || typeof name !== 'string') {
        res.status(400).json({ success: false, error: 'Snapshot name is required' });
        return;
      }

      const snapshot: Snapshot = {
        name,
        elements: Array.from(state.elements.values()),
        createdAt: new Date().toISOString()
      };
      state.snapshots.set(name, snapshot);
      res.json({ success: true, name, elementCount: snapshot.elements.length, createdAt: snapshot.createdAt });
    } catch (error) {
      logger.error('Error saving snapshot:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.get('/snapshots', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const list = Array.from(state.snapshots.values()).map((s) => ({
        name: s.name,
        elementCount: s.elements.length,
        createdAt: s.createdAt
      }));
      res.json({ success: true, snapshots: list, count: list.length });
    } catch (error) {
      logger.error('Error listing snapshots:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.get('/snapshots/:name', (req, res) => {
    try {
      const docId = resolveDocId(req);
      const state = getDocumentState(docId);
      const snapshot = state.snapshots.get(req.params.name!);
      if (!snapshot) {
        res.status(404).json({ success: false, error: `Snapshot "${req.params.name}" not found` });
        return;
      }
      res.json({ success: true, snapshot });
    } catch (error) {
      logger.error('Error fetching snapshot:', error);
      res.status(500).json({ success: false, error: (error as Error).message });
    }
  });

  router.get('/sync/status', (req, res) => {
    const docId = resolveDocId(req);
    const state = getDocumentState(docId);
    res.json({
      success: true,
      docId,
      elementCount: state.elements.size,
      timestamp: new Date().toISOString(),
      websocketClients: state.clients.size
    });
  });

  return router;
}

app.get('/health', (req: Request, res: Response) => {
  const docs = Array.from(documents.entries()).map(([docId, state]) => ({
    docId,
    elementsCount: state.elements.size,
    websocketClients: state.clients.size
  }));

  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    host: HOST,
    port: PORT,
    documents: docs,
    documentCount: docs.length
  });
});

app.use('/api/docs/:docId', authMiddleware, createApiRouter((req) => docIdFromRequest(req, DEFAULT_DOC_ID)));
app.use('/api', authMiddleware, createApiRouter(() => DEFAULT_DOC_ID));

app.get('/', (req: Request, res: Response) => {
  const htmlFile = path.join(__dirname, '../dist/frontend/index.html');
  res.sendFile(htmlFile, (err) => {
    if (err) {
      logger.error('Error serving frontend:', err);
      res.status(404).send('Frontend not found. Please run "npm run build" first.');
    }
  });
});

app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
  logger.error('Unhandled error:', err);
  res.status(500).json({ success: false, error: 'Internal server error' });
});

server.listen(PORT, HOST, () => {
  logger.info(`Canvas server running on http://${HOST}:${PORT}`);
  logger.info(`WebSocket server running on ws://${HOST}:${PORT}`);
  logger.info(`Canvas auth token: ${AUTH_TOKEN}`);
  logger.info(`Default docId: ${DEFAULT_DOC_ID}`);
  if (allowedOrigins.length > 0) {
    logger.info(`Allowed origins: ${allowedOrigins.join(', ')}`);
  }
});

export default app;
