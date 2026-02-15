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

export interface AgentRuntime {
  session: any;
  sessionManager: SessionManager;
  authStorage: AuthStorage;
  modelRegistry: ModelRegistry;
}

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

/**
 * Merge ~/.pi/agent/auth.json into app-scoped auth store.
 * - Never writes to ~/.pi
 * - Keeps app api_key overrides
 * - Updates oauth credentials if source has newer expiry
 */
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

    // Keep app explicit API key overrides
    if (dstCred?.type === 'api_key') continue;

    // Merge oauth only if source has newer expiry
    if (srcCred?.type === 'oauth' && dstCred?.type === 'oauth') {
      const srcExp = Number(srcCred?.expires || 0);
      const dstExp = Number(dstCred?.expires || 0);
      if (srcExp > dstExp) {
        dst[provider as string] = srcCred;
        changed = true;
      }
      continue;
    }

    // Fallback: prefer source credential
    dst[provider as string] = srcCred;
    changed = true;
  }

  if (changed) {
    writeJson(appAuth, dst);
  }

  return true;
}

export async function createAgentRuntime(): Promise<AgentRuntime> {
  const storageRoot = getAgentStorageRoot();
  const sessionsDir = path.join(storageRoot, 'sessions');
  ensureDir(storageRoot);
  ensureDir(sessionsDir);

  // Keep app-scoped auth fresh with ~/.pi auth (read-only from ~/.pi)
  importPiAuthIfPresent();

  const authStorage = new AuthStorage(path.join(storageRoot, 'auth.json'));
  const modelRegistry = new ModelRegistry(authStorage, path.join(storageRoot, 'models.json'));
  const sessionManager = SessionManager.create(process.cwd(), sessionsDir);

  const canvas = getCanvasServerState();
  const tools = createCanvasTools({
    canvasBaseUrl: `http://127.0.0.1:${canvas.port}`,
    authToken: canvas.authToken,
    docId: 'default'
  });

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
      `After using tools, briefly summarize what changed on canvas.`
  });

  await resourceLoader.reload();

  const { session } = await createAgentSession({
    authStorage,
    modelRegistry,
    sessionManager,
    tools: [],
    customTools: tools,
    resourceLoader,
    cwd: process.cwd(),
    permissionMode: 'default'
  } as any);

  return { session, sessionManager, authStorage, modelRegistry };
}
