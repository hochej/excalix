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

export function createCanvasTools(ctx: ToolContext): any[] {
  const endpoint = (path: string) => `${ctx.canvasBaseUrl}/api/docs/${encodeURIComponent(ctx.docId)}${path}`;

  return [
    {
      name: 'create_element',
      description: 'Create Excalidraw element',
      parameters: Type.Object({
        type: Type.String(),
        x: Type.Number(),
        y: Type.Number()
      }),
      execute: async (_id: string, params: any, _onUpdate: any, _toolCtx: any, signal: AbortSignal) => {
        const response = await fetch(endpoint('/elements'), {
          method: 'POST',
          headers: authHeaders(ctx.authToken),
          body: JSON.stringify(params),
          signal
        });
        const data = await response.json();
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
      }
    },
    {
      name: 'describe_scene',
      description: 'Describe current scene elements',
      parameters: Type.Object({}),
      execute: async (_id: string, _params: any, _onUpdate: any, _toolCtx: any, signal: AbortSignal) => {
        const response = await fetch(endpoint('/elements'), {
          headers: authHeaders(ctx.authToken),
          signal
        });
        const data = await response.json();
        const elements = data.elements || [];
        const summary = `elements=${elements.length}, types=${[...new Set(elements.map((e: any) => e.type))].join(', ')}`;
        return { content: [{ type: 'text', text: summary }] };
      }
    }
  ];
}
