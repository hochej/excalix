export interface GeneratedToolSchema {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const generatedToolSchema: GeneratedToolSchema[] = [
  {
    name: 'create_element',
    description: 'Create an Excalidraw element',
    inputSchema: {
      type: 'object',
      properties: {
        type: { type: 'string' },
        x: { type: 'number' },
        y: { type: 'number' }
      },
      required: ['type', 'x', 'y']
    }
  },
  {
    name: 'update_element',
    description: 'Update an Excalidraw element',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' }
      },
      required: ['id']
    }
  },
  {
    name: 'delete_element',
    description: 'Delete an Excalidraw element',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' }
      },
      required: ['id']
    }
  }
];
