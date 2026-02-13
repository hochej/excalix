import { Type } from '@sinclair/typebox';

interface ToolContext {
  canvasBaseUrl: string;
  authToken: string;
  docId: string;
}

function authHeaders(token: string): HeadersInit {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  };
}

function endpoint(ctx: ToolContext, path: string): string {
  return `${ctx.canvasBaseUrl}/api/docs/${encodeURIComponent(ctx.docId)}${path}`;
}

function toAbortSignal(maybeSignal: unknown): AbortSignal | undefined {
  if (!maybeSignal || typeof maybeSignal !== 'object') return undefined;
  const s = maybeSignal as any;
  if (typeof s.aborted === 'boolean' && typeof s.addEventListener === 'function') {
    return s as AbortSignal;
  }
  return undefined;
}

async function callCanvas(
  ctx: ToolContext,
  path: string,
  init: RequestInit,
  signal?: unknown
): Promise<any> {
  const safeSignal = toAbortSignal(signal);

  const response = await fetch(endpoint(ctx, path), {
    ...init,
    headers: {
      ...(init.headers || {}),
      ...authHeaders(ctx.authToken)
    },
    ...(safeSignal ? { signal: safeSignal } : {})
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error || `Canvas API failed: ${response.status}`);
  }
  return data;
}

export function createCanvasTools(ctx: ToolContext): any[] {
  return [
    {
      name: 'create_element',
      description: 'Create one Excalidraw element on the canvas.',
      parameters: Type.Object({
        type: Type.String(),
        x: Type.Number(),
        y: Type.Number(),
        width: Type.Optional(Type.Number()),
        height: Type.Optional(Type.Number()),
        text: Type.Optional(Type.String()),
        backgroundColor: Type.Optional(Type.String()),
        strokeColor: Type.Optional(Type.String())
      }),
      execute: async (_id: string, params: any, _onUpdate: any, _toolCtx: any, signal: AbortSignal) => {
        const data = await callCanvas(
          ctx,
          '/elements',
          {
            method: 'POST',
            body: JSON.stringify(params)
          },
          signal
        );
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
    },
    {
      name: 'batch_create_elements',
      description: 'Create multiple Excalidraw elements in one operation.',
      parameters: Type.Object({
        elements: Type.Array(Type.Any())
      }),
      execute: async (_id: string, params: any, _onUpdate: any, _toolCtx: any, signal: AbortSignal) => {
        const data = await callCanvas(
          ctx,
          '/elements/batch',
          {
            method: 'POST',
            body: JSON.stringify({ elements: params.elements || [] })
          },
          signal
        );
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
    },
    {
      name: 'create_from_mermaid',
      description: 'Render a Mermaid diagram directly onto the Excalidraw canvas.',
      parameters: Type.Object({
        mermaidDiagram: Type.String(),
        config: Type.Optional(Type.Any())
      }),
      execute: async (_id: string, params: any, _onUpdate: any, _toolCtx: any, signal: AbortSignal) => {
        const data = await callCanvas(
          ctx,
          '/elements/from-mermaid',
          {
            method: 'POST',
            body: JSON.stringify({ mermaidDiagram: params.mermaidDiagram, config: params.config })
          },
          signal
        );
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
    },
    {
      name: 'clear_canvas',
      description: 'Remove all elements from the current canvas.',
      parameters: Type.Object({}),
      execute: async (_id: string, _params: any, _onUpdate: any, _toolCtx: any, signal: AbortSignal) => {
        const data = await callCanvas(
          ctx,
          '/elements/clear',
          {
            method: 'DELETE'
          },
          signal
        );
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
    },
    {
      name: 'set_viewport',
      description: 'Adjust viewport to fit content or focus target element.',
      parameters: Type.Object({
        scrollToContent: Type.Optional(Type.Boolean()),
        scrollToElementId: Type.Optional(Type.String())
      }),
      execute: async (_id: string, params: any, _onUpdate: any, _toolCtx: any, signal: AbortSignal) => {
        const data = await callCanvas(
          ctx,
          '/viewport',
          {
            method: 'POST',
            body: JSON.stringify(params || {})
          },
          signal
        );
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
    },
    {
      name: 'describe_scene',
      description: 'Describe current scene elements and counts from canvas backend.',
      parameters: Type.Object({}),
      execute: async (_id: string, _params: any, _onUpdate: any, _toolCtx: any, signal: AbortSignal) => {
        const data = await callCanvas(
          ctx,
          '/elements',
          {
            method: 'GET'
          },
          signal
        );
        const elements = data.elements || [];
        const types = [...new Set(elements.map((e: any) => e.type))].join(', ');
        return {
          content: [{ type: 'text', text: `elements=${elements.length}${types ? `; types=${types}` : ''}` }]
        };
      }
    }
  ];
}
