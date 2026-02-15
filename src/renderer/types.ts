export interface CanvasState {
  port: number;
  authToken: string;
  status: 'starting' | 'ready' | 'error' | 'stopped';
}

export type ChatMessage = {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  text: string;
  status?: 'running' | 'done' | 'error';
};

export type Tab = { id: string; name: string; docId: string };
export type ModelOption = { provider: string; id: string; name: string; key: string };

/** Recursive tree node matching pi's SessionTreeNode structure */
export type TreeNode = {
  id: string;
  entryType: string; // 'message' | 'compaction' | 'branch_summary' | 'model_change' | etc.
  role: string; // for messages: 'user' | 'assistant' | 'toolResult'; otherwise ''
  preview: string;
  isLeaf: boolean;
  isOnActivePath: boolean;
  hasSnapshot: boolean;
  label?: string;
  children: TreeNode[];
};

/** Flat node for rendering — produced by flattening the tree */
export type FlatTreeNode = TreeNode & {
  depth: number;
  connector: '' | 'mid' | 'last'; // '' = no connector, 'mid' = ├─, 'last' = └─
  hasMoreSiblings: boolean; // whether parent has more children below (for gutter │)
  /** Gutter state per depth level — true means draw │ */
  gutters: boolean[];
};
