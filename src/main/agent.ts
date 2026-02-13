import path from 'node:path';
import { mkdirSync, existsSync, copyFileSync } from 'node:fs';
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

export function getAgentStorageRoot(): string {
  return path.join(app.getPath('userData'), 'excalix-agent');
}

export function importPiAuthIfPresent(): boolean {
  const appStorage = getAgentStorageRoot();
  ensureDir(appStorage);
  const appAuth = path.join(appStorage, 'auth.json');
  if (existsSync(appAuth)) return true;

  const legacyAuth = path.join(app.getPath('home'), '.pi', 'agent', 'auth.json');
  if (!existsSync(legacyAuth)) return false;
  copyFileSync(legacyAuth, appAuth);
  return true;
}

export async function createAgentRuntime(): Promise<AgentRuntime> {
  const storageRoot = getAgentStorageRoot();
  const sessionsDir = path.join(storageRoot, 'sessions');
  ensureDir(storageRoot);
  ensureDir(sessionsDir);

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
    appendSystemPrompt: `You are Excalix, an Excalidraw canvas assistant.\nWhen the user asks to draw, edit, align, layout, or update a diagram, you MUST use the available canvas tools to modify the actual canvas.\nDo NOT provide ASCII art or Mermaid as final output unless the user explicitly asks for text-only output.\nAfter using tools, briefly summarize what changed on canvas.`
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
