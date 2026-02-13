import path from 'node:path';
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { app } from 'electron';

interface Checkpoint {
  sessionId: string;
  docId: string;
  timestamp: string;
  appVersion: string;
  schemaVersion: number;
  lastCanvasRevision: number;
  elementCount: number;
}

function ensureDir(p: string): void {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
}

function atomicWrite(filePath: string, content: string): void {
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  renameSync(tmp, filePath);
}

export function getSessionsDir(): string {
  const dir = path.join(app.getPath('userData'), 'excalix-agent', 'sessions');
  ensureDir(dir);
  return dir;
}

export async function fetchCanvasSnapshot(canvasBaseUrl: string, authToken: string, docId: string): Promise<any> {
  const response = await fetch(`${canvasBaseUrl}/api/docs/${encodeURIComponent(docId)}/elements`, {
    headers: { Authorization: `Bearer ${authToken}` }
  });
  const data = await response.json();
  return {
    type: 'excalidraw',
    version: 2,
    source: 'excalix',
    elements: data.elements || [],
    appState: {},
    files: {}
  };
}

export async function saveCanvasSession(args: {
  sessionId: string;
  docId: string;
  canvasBaseUrl: string;
  authToken: string;
}): Promise<{ sessionPath: string; canvasPath: string; checkpointPath: string }> {
  const sessionsDir = getSessionsDir();
  const sessionPath = path.join(sessionsDir, `${args.sessionId}.jsonl`);
  const canvasPath = path.join(sessionsDir, `${args.sessionId}.excalidraw.json`);
  const checkpointPath = path.join(sessionsDir, `${args.sessionId}.checkpoint.json`);

  const snapshot = await fetchCanvasSnapshot(args.canvasBaseUrl, args.authToken, args.docId);

  atomicWrite(sessionPath, '');
  atomicWrite(canvasPath, JSON.stringify(snapshot, null, 2));

  const checkpoint: Checkpoint = {
    sessionId: args.sessionId,
    docId: args.docId,
    timestamp: new Date().toISOString(),
    appVersion: app.getVersion(),
    schemaVersion: 1,
    lastCanvasRevision: Date.now(),
    elementCount: snapshot.elements.length
  };

  atomicWrite(checkpointPath, JSON.stringify(checkpoint, null, 2));

  return { sessionPath, canvasPath, checkpointPath };
}

export function loadCanvasSession(sessionId: string): { canvas: any; checkpoint: Checkpoint } {
  const sessionsDir = getSessionsDir();
  const canvasPath = path.join(sessionsDir, `${sessionId}.excalidraw.json`);
  const checkpointPath = path.join(sessionsDir, `${sessionId}.checkpoint.json`);

  const canvas = JSON.parse(readFileSync(canvasPath, 'utf8'));
  const checkpoint = JSON.parse(readFileSync(checkpointPath, 'utf8')) as Checkpoint;

  if (checkpoint.schemaVersion !== 1) {
    throw new Error(`Unsupported checkpoint schema: ${checkpoint.schemaVersion}`);
  }

  return { canvas, checkpoint };
}
