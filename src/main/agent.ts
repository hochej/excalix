import path from 'node:path';
import { mkdirSync, existsSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { app } from 'electron';
import {
  AuthStorage,
  SessionManager,
  createAgentSession,
  ModelRegistry,
  DefaultResourceLoader
} from '@mariozechner/pi-coding-agent';

import { createCanvasTools } from './tools';
import { getCanvasServerState } from './canvas-server';

/* ── Types ── */

export interface SharedRuntime {
  authStorage: AuthStorage;
  modelRegistry: ModelRegistry;
  resourceLoader: DefaultResourceLoader;
}

export interface DocSession {
  session: any;
  sessionManager: SessionManager;
}

/* ── Helpers ── */

function ensureDir(p: string): void {
  if (!existsSync(p)) mkdirSync(p, { recursive: true });
}

function readJson(filePath: string): Record<string, any> {
  try {
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return {};
  }
}

function writeJson(filePath: string, value: Record<string, any>): void {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

export function getAgentStorageRoot(): string {
  return path.join(app.getPath('userData'), 'excalix-agent');
}

/* ── Pi auth import ── */

export function importPiAuthIfPresent(): boolean {
  const appStorage = getAgentStorageRoot();
  ensureDir(appStorage);

  const appAuth = path.join(appStorage, 'auth.json');
  const piAuth = path.join(app.getPath('home'), '.pi', 'agent', 'auth.json');

  if (!existsSync(piAuth)) return false;

  if (!existsSync(appAuth)) {
    copyFileSync(piAuth, appAuth);
    return true;
  }

  const dst = readJson(appAuth);
  const src = readJson(piAuth);

  let changed = false;

  for (const [provider, srcCred] of Object.entries(src)) {
    const dstCred = dst[provider as string];

    if (!dstCred) {
      dst[provider as string] = srcCred;
      changed = true;
      continue;
    }

    if (dstCred?.type === 'api_key') continue;

    if (srcCred?.type === 'oauth' && dstCred?.type === 'oauth') {
      const srcExp = Number(srcCred?.expires || 0);
      const dstExp = Number(dstCred?.expires || 0);
      if (srcExp > dstExp) {
        dst[provider as string] = srcCred;
        changed = true;
      }
      continue;
    }

    dst[provider as string] = srcCred;
    changed = true;
  }

  if (changed) {
    writeJson(appAuth, dst);
  }

  return true;
}

/* ── Shared runtime (auth, models, resource loader — created once) ── */

export async function createSharedRuntime(): Promise<SharedRuntime> {
  const storageRoot = getAgentStorageRoot();
  ensureDir(storageRoot);
  ensureDir(path.join(storageRoot, 'sessions'));

  importPiAuthIfPresent();

  const authStorage = new AuthStorage(path.join(storageRoot, 'auth.json'));
  const modelRegistry = new ModelRegistry(authStorage, path.join(storageRoot, 'models.json'));

  const packagedSkillPath = path.join(app.getAppPath(), 'resources', 'excalidraw-skill');
  const localSkillPath = path.join(app.getAppPath(), 'excalix', 'canvas-server', 'skills', 'excalidraw-skill');
  const skillPath = existsSync(packagedSkillPath) ? packagedSkillPath : localSkillPath;

  const resourceLoader = new DefaultResourceLoader({
    cwd: process.cwd(),
    agentDir: storageRoot,
    additionalSkillPaths: [skillPath],
    appendSystemPrompt:
      `You are Excalix, an Excalidraw canvas assistant.\n` +
      `When the user asks to draw, edit, align, layout, or update a diagram, you MUST use the available canvas tools to modify the actual canvas.\n` +
      `Do NOT provide ASCII art or Mermaid as final output unless the user explicitly asks for text-only output.\n` +
      `After using tools, briefly summarize what changed on canvas.\n` +
      `Never use emojis in your responses. Write in plain, concise text.`
  });

  await resourceLoader.reload();

  return { authStorage, modelRegistry, resourceLoader };
}

/* ── Per-doc session (one per tab — owns its own pi session + canvas tools) ── */

export async function createDocSession(docId: string, shared: SharedRuntime): Promise<DocSession> {
  const storageRoot = getAgentStorageRoot();
  const sessionsDir = path.join(storageRoot, 'sessions');
  ensureDir(sessionsDir);

  const canvas = getCanvasServerState();
  const tools = createCanvasTools({
    canvasBaseUrl: `http://127.0.0.1:${canvas.port}`,
    authToken: canvas.authToken,
    docId
  });

  const sessionManager = SessionManager.create(process.cwd(), sessionsDir);

  const { session } = await createAgentSession({
    authStorage: shared.authStorage,
    modelRegistry: shared.modelRegistry,
    sessionManager,
    tools: [],
    customTools: tools,
    resourceLoader: shared.resourceLoader,
    cwd: process.cwd(),
    permissionMode: 'default'
  } as any);

  return { session, sessionManager };
}
