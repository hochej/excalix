import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatTreeNode, TreeNode } from '../types';
import { Modal } from './Modal';

/* ── Flatten tree for rendering ── */

type FilterMode = 'default' | 'user-only' | 'all';

const HIDDEN_IN_DEFAULT = new Set([
  'label',
  'custom',
  'model_change',
  'thinking_level_change',
  'session_info'
]);

function shouldShow(node: TreeNode, mode: FilterMode): boolean {
  if (mode === 'all') return true;
  if (mode === 'user-only') {
    return node.entryType === 'message' && node.role === 'user';
  }
  // default: hide settings entries, hide tool-only assistant messages
  if (HIDDEN_IN_DEFAULT.has(node.entryType)) return false;
  if (node.entryType === 'message' && node.role === 'toolResult') return false;
  // Hide empty assistant messages (tool-call-only)
  if (node.entryType === 'message' && node.role === 'assistant' && !node.preview.trim()) return false;
  return true;
}

function flattenTree(
  roots: TreeNode[],
  filterMode: FilterMode,
  searchQuery: string
): FlatTreeNode[] {
  const result: FlatTreeNode[] = [];
  const query = searchQuery.toLowerCase().trim();

  function matchesSearch(node: TreeNode): boolean {
    if (!query) return true;
    if (node.preview.toLowerCase().includes(query)) return true;
    if (node.role.includes(query)) return true;
    if (node.label?.toLowerCase().includes(query)) return true;
    return false;
  }

  /** Collect visible children: nodes that either pass filter+search or have visible descendants */
  function getVisibleChildren(nodes: TreeNode[]): TreeNode[] {
    return nodes.filter((n) => hasVisibleDescendant(n));
  }

  function hasVisibleDescendant(node: TreeNode): boolean {
    if (shouldShow(node, filterMode) && matchesSearch(node)) return true;
    return node.children.some(hasVisibleDescendant);
  }

  // Pi's approach: indent only increases at branch points (multiple visible children).
  // Single-child chains stay flat. Connectors only shown at branch points.
  // justBranched tracks whether the parent was a branch point (for one extra indent
  // on the first generation after a branch).

  type StackEntry = [
    node: TreeNode,
    indent: number,
    justBranched: boolean,
    showConnector: boolean,
    isLast: boolean,
    gutters: boolean[]
  ];

  const stack: StackEntry[] = [];

  // Seed with roots (push in reverse so first root is processed first)
  const visibleRoots = getVisibleChildren(roots);
  const multipleRoots = visibleRoots.length > 1;
  for (let i = visibleRoots.length - 1; i >= 0; i--) {
    stack.push([
      visibleRoots[i],
      multipleRoots ? 1 : 0,    // roots at indent 0 unless multiple roots
      multipleRoots,              // justBranched if multiple roots
      multipleRoots,              // showConnector if multiple roots
      i === visibleRoots.length - 1, // isLast
      []
    ]);
  }

  while (stack.length > 0) {
    const [node, indent, justBranched, showConnector, isLast, gutters] =
      stack.pop()!;

    const show = shouldShow(node, filterMode) && matchesSearch(node);

    if (show) {
      const connector: FlatTreeNode['connector'] =
        showConnector ? (isLast ? 'last' : 'mid') : '';

      result.push({
        ...node,
        depth: indent,
        connector,
        hasMoreSiblings: !isLast,
        gutters: [...gutters]
      });
    }

    // Get visible children for branching logic
    const visibleKids = getVisibleChildren(node.children);
    const multipleChildren = visibleKids.length > 1;

    // Pi's indent rules:
    // - Multiple children (branch point): children get indent + 1
    // - First generation after a branch (justBranched && indent > 0): indent + 1
    // - Single-child chain: stay flat (same indent)
    let childIndent: number;
    if (!show) {
      childIndent = indent; // hidden node: don't change indent
    } else if (multipleChildren) {
      childIndent = indent + 1;
    } else if (justBranched && indent > 0) {
      childIndent = indent + 1;
    } else {
      childIndent = indent; // single-child chain: stay flat
    }

    // Build gutters for children.
    // Only add a gutter entry when this node actually showed a connector
    // (so descendants know whether to draw │ lines).
    const childGutters =
      show && showConnector
        ? [...gutters, !isLast]
        : gutters;

    // Push children in reverse order (so first child is processed first)
    for (let i = visibleKids.length - 1; i >= 0; i--) {
      stack.push([
        visibleKids[i],
        childIndent,
        multipleChildren,         // justBranched for the children
        multipleChildren,         // connectors only shown when parent had multiple children
        i === visibleKids.length - 1, // isLast
        childGutters
      ]);
    }
  }

  return result;
}

/* ── Display helpers ── */

function roleLabel(node: FlatTreeNode): { text: string; className: string } {
  if (node.entryType === 'message') {
    if (node.role === 'user') return { text: 'You', className: 'tree-role--user' };
    if (node.role === 'assistant') return { text: 'Asst', className: 'tree-role--assistant' };
    if (node.role === 'toolResult') return { text: 'Tool', className: 'tree-role--tool' };
    return { text: node.role, className: 'tree-role--other' };
  }
  if (node.entryType === 'compaction') return { text: 'Compact', className: 'tree-role--meta' };
  if (node.entryType === 'branch_summary')
    return { text: 'Summary', className: 'tree-role--meta' };
  return { text: node.entryType, className: 'tree-role--other' };
}

function connectorChars(node: FlatTreeNode): string {
  // Build gutter prefix
  let gutter = '';
  for (let i = 0; i < node.gutters.length; i++) {
    gutter += node.gutters[i] ? '\u2502  ' : '   '; // │ or space
  }

  if (node.connector === 'mid') return gutter + '\u251C\u2500 '; // ├─
  if (node.connector === 'last') return gutter + '\u2514\u2500 '; // └─
  return gutter;
}

const FILTER_LABELS: Record<FilterMode, string> = {
  default: 'Default',
  'user-only': 'User only',
  all: 'All entries'
};

const FILTER_CYCLE: FilterMode[] = ['default', 'user-only', 'all'];

/* ── Component ── */

export function TreeModal({
  docId,
  onNavigate,
  onClose
}: {
  docId: string;
  onNavigate: (entryId: string, restoreCanvas: boolean) => void;
  onClose: () => void;
}): JSX.Element {
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [leafId, setLeafId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('default');
  const [selectedIdx, setSelectedIdx] = useState(-1);

  const listRef = useRef<HTMLDivElement | null>(null);
  const selectedRef = useRef<HTMLDivElement | null>(null);

  const hasAnySnapshot = useMemo(() => {
    function check(nodes: TreeNode[]): boolean {
      return nodes.some((n) => n.hasSnapshot || check(n.children));
    }
    return check(tree);
  }, [tree]);

  // Fetch tree
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await window.excalix.getTree(docId);
        if (cancelled) return;
        if (!result?.ok) {
          setError(result?.error || 'Could not load session tree');
        } else {
          setTree(result.tree || []);
          setLeafId(result.leafId || null);
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [docId]);

  const flat = useMemo(() => flattenTree(tree, filterMode, search), [tree, filterMode, search]);

  // Auto-select current leaf on first load
  useEffect(() => {
    if (flat.length === 0) return;
    if (selectedIdx >= 0) return; // already selected
    const leafIdx = flat.findIndex((n) => n.isLeaf);
    setSelectedIdx(leafIdx >= 0 ? leafIdx : flat.length - 1);
  }, [flat, selectedIdx]);

  // Scroll selected into view
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedIdx]);

  // Keyboard navigation
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'ArrowUp' || (e.key === 'k' && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === 'ArrowDown' || (e.key === 'j' && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(flat.length - 1, i + 1));
      } else if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [flat.length, onClose]);

  const cycleFilter = useCallback(() => {
    setFilterMode((prev) => {
      const idx = FILTER_CYCLE.indexOf(prev);
      return FILTER_CYCLE[(idx + 1) % FILTER_CYCLE.length];
    });
    setSelectedIdx(-1); // reset selection
  }, []);

  const handleNavigate = useCallback(
    (entryId: string, restoreCanvas: boolean) => {
      onNavigate(entryId, restoreCanvas);
      onClose();
    },
    [onNavigate, onClose]
  );

  return (
    <Modal
      title="Session Tree"
      subtitle="Navigate to any point across all branches"
      width={680}
      onClose={onClose}
    >
      <div className="scope-toolbar">
        <input
          className="scope-search"
          type="text"
          placeholder="Search messages..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setSelectedIdx(-1);
          }}
          autoFocus
        />
        <button className="btn btn--ghost btn--xs tree-filter-btn" onClick={cycleFilter}>
          {FILTER_LABELS[filterMode]}
        </button>
      </div>

      {hasAnySnapshot && (
        <div className="tree-legend">
          <span className="tree-legend__item">
            <span className="tree-snapshot-dot" />
            Canvas snapshot
          </span>
          <span className="tree-legend__item">
            <span className="tree-active-dot" />
            Active path
          </span>
        </div>
      )}

      <div className="tree-list" ref={listRef}>
        {loading ? (
          <div className="tree-list__empty">Loading session tree...</div>
        ) : error ? (
          <div className="tree-list__empty">{error}</div>
        ) : flat.length === 0 ? (
          <div className="tree-list__empty">
            {tree.length === 0
              ? 'No session history yet'
              : 'No entries match your filter/search'}
          </div>
        ) : (
          flat.map((node, i) => {
            const rl = roleLabel(node);
            const isSelected = i === selectedIdx;
            const isCurrent = node.isLeaf;

            return (
              <div
                key={`${node.id}-${i}`}
                ref={isSelected ? selectedRef : undefined}
                className={[
                  'tree-row',
                  isSelected ? 'is-selected' : '',
                  isCurrent ? 'is-current' : '',
                  node.isOnActivePath ? 'is-active-path' : ''
                ]
                  .filter(Boolean)
                  .join(' ')}
                onClick={() => setSelectedIdx(i)}
                onDoubleClick={() => !isCurrent && handleNavigate(node.id, false)}
              >
                {/* Tree connectors */}
                <span className="tree-row__prefix">
                  {connectorChars(node)}
                </span>

                {/* Active path dot */}
                {node.isOnActivePath && <span className="tree-active-dot" />}

                {/* Role badge */}
                <span className={`tree-row__role ${rl.className}`}>{rl.text}</span>

                {/* Snapshot indicator */}
                {node.hasSnapshot && (
                  <span className="tree-snapshot-dot" title="Canvas snapshot" />
                )}

                {/* Label */}
                {node.label && (
                  <span className="tree-row__label">[{node.label}]</span>
                )}

                {/* Preview text */}
                <span className="tree-row__preview">
                  {node.preview || '(empty)'}
                </span>

                {/* Current / branch indicator */}
                {node.children.length > 1 && (
                  <span className="tree-row__branch-count" title="Branch point">
                    {node.children.length}
                  </span>
                )}

                {/* Right side actions */}
                <span className="tree-row__actions">
                  {isCurrent ? (
                    <span className="tree-row__current-badge">current</span>
                  ) : isSelected ? (
                    <>
                      <button
                        className="btn btn--ghost btn--xs tree-nav-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleNavigate(node.id, false);
                        }}
                      >
                        Go here
                      </button>
                      {node.hasSnapshot && (
                        <button
                          className="btn btn--ghost btn--xs tree-nav-btn tree-nav-btn--canvas"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleNavigate(node.id, true);
                          }}
                        >
                          + Canvas
                        </button>
                      )}
                    </>
                  ) : null}
                </span>
              </div>
            );
          })
        )}
      </div>

      <div className="modal__footer">
        <span className="tree-footer-hint">
          {flat.length} entr{flat.length === 1 ? 'y' : 'ies'}
          {' -- '}
          Arrow keys to navigate, double-click or Enter to go, Esc to close
        </span>
        <button className="btn btn--ghost btn--sm" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
