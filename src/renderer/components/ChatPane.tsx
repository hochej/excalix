import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChatMessage } from '../types';

const COMMANDS = [
  { name: '/new', description: 'Start a new session' },
  { name: '/name', description: 'Rename tab and session', hasArgs: true },
  { name: '/compact', description: 'Compact context window', hasArgs: true },
  { name: '/session', description: 'Show session info' },
  { name: '/tree', description: 'Browse session history' },
  { name: '/help', description: 'Show available commands' }
];

function roleLabel(role: ChatMessage['role']): string {
  if (role === 'user') return 'You';
  if (role === 'assistant') return 'Assistant';
  return 'Runtime';
}

function statusLabel(status?: ChatMessage['status']): string {
  if (status === 'running') return 'running';
  if (status === 'error') return 'failed';
  return 'done';
}

function statusClass(status?: ChatMessage['status']): string {
  if (status === 'running') return 'chip chip--running';
  if (status === 'error') return 'chip chip--error';
  return 'chip chip--done';
}

export function ChatPane({
  activeTabName,
  chatWidth,
  isSending,
  listRef,
  messages,
  prompt,
  onPromptChange,
  onPromptSubmit,
  onSave,
  onExport
}: {
  activeTabName: string;
  chatWidth: number;
  isSending: boolean;
  listRef: React.RefObject<HTMLDivElement>;
  messages: ChatMessage[];
  prompt: string;
  onPromptChange: (value: string) => void;
  onPromptSubmit: (overrideText?: string) => void;
  onSave: () => void;
  onExport: (format: 'png' | 'svg') => void;
}): JSX.Element {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const paletteRef = useRef<HTMLDivElement | null>(null);

  // Command palette: visible when input is just a slash prefix with no spaces after the command word
  const commandQuery = useMemo(() => {
    const trimmed = prompt.trimStart();
    if (!trimmed.startsWith('/')) return null;
    // Only show palette for the command word itself (no space yet = still typing command)
    if (trimmed.includes(' ')) return null;
    return trimmed.slice(1).toLowerCase();
  }, [prompt]);

  const filteredCommands = useMemo(() => {
    if (commandQuery === null) return [];
    if (commandQuery === '') return COMMANDS;
    return COMMANDS.filter(
      (cmd) =>
        cmd.name.slice(1).includes(commandQuery) ||
        cmd.description.toLowerCase().includes(commandQuery)
    );
  }, [commandQuery]);

  const paletteVisible = filteredCommands.length > 0;

  // Reset selection when filtered list changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [filteredCommands.length]);

  // Scroll selected item into view
  useEffect(() => {
    if (!paletteVisible || !paletteRef.current) return;
    const item = paletteRef.current.children[selectedIndex] as HTMLElement | undefined;
    item?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, paletteVisible]);

  const selectCommand = useCallback(
    (name: string) => {
      onPromptChange(name + ' ');
      // Refocus textarea after selection
      const ta = document.querySelector('.composer textarea') as HTMLTextAreaElement | null;
      ta?.focus();
    },
    [onPromptChange]
  );

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (paletteVisible) {
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setSelectedIndex((prev) => (prev > 0 ? prev - 1 : filteredCommands.length - 1));
          return;
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setSelectedIndex((prev) => (prev < filteredCommands.length - 1 ? prev + 1 : 0));
          return;
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          const cmd = filteredCommands[selectedIndex];
          if (cmd) {
            if (cmd.hasArgs) {
              selectCommand(cmd.name);
            } else {
              onPromptChange(cmd.name);
              onPromptSubmit(cmd.name);
            }
          }
          return;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          onPromptChange('');
          return;
        }
        if (event.key === 'Tab') {
          event.preventDefault();
          const cmd = filteredCommands[selectedIndex];
          if (cmd) selectCommand(cmd.name);
          return;
        }
      } else {
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          onPromptSubmit();
        }
      }
    },
    [paletteVisible, filteredCommands, selectedIndex, onPromptChange, onPromptSubmit, selectCommand]
  );

  const closeExportMenu = (event: React.MouseEvent<HTMLButtonElement>): void => {
    const root = event.currentTarget.closest('details');
    if (root) root.removeAttribute('open');
  };

  return (
    <aside className="chat-pane" style={{ width: chatWidth }}>
      <div className="chat-pane__header">
        <span className="chat-pane__title">{activeTabName}</span>
        <div className="chat-pane__actions">
          <button className="btn btn--ghost btn--sm" onClick={onSave}>
            Save
          </button>
          <details className="menu">
            <summary className="btn btn--ghost btn--sm">Export</summary>
            <div className="menu__popover">
              <button
                className="menu__item"
                onClick={(event) => {
                  onExport('png');
                  closeExportMenu(event);
                }}
              >
                PNG
              </button>
              <button
                className="menu__item"
                onClick={(event) => {
                  onExport('svg');
                  closeExportMenu(event);
                }}
              >
                SVG
              </button>
            </div>
          </details>
        </div>
      </div>

      <div className="message-list" ref={listRef}>
        {messages.map((message) => (
          <article key={message.id} className={`message message--${message.role}`}>
            <div className="message__label">
              {roleLabel(message.role)}
              {message.role === 'tool' ? (
                <> · <span className={statusClass(message.status)}>{statusLabel(message.status)}</span></>
              ) : null}
            </div>
            <p className="message__body">{message.text}</p>
          </article>
        ))}
      </div>

      <footer className="composer">
        {paletteVisible ? (
          <div className="cmd-palette" ref={paletteRef}>
            {filteredCommands.map((cmd, i) => (
              <button
                key={cmd.name}
                className={`cmd-palette__item ${i === selectedIndex ? 'is-selected' : ''}`}
                onMouseEnter={() => setSelectedIndex(i)}
                onMouseDown={(e) => {
                  e.preventDefault(); // keep textarea focused
                  if (cmd.hasArgs) {
                    selectCommand(cmd.name);
                  } else {
                    onPromptChange(cmd.name);
                    onPromptSubmit(cmd.name);
                  }
                }}
              >
                <span className="cmd-palette__name">{cmd.name}</span>
                <span className="cmd-palette__desc">{cmd.description}</span>
              </button>
            ))}
          </div>
        ) : null}
        <div className="composer__input-wrap">
          <textarea
            value={prompt}
            placeholder="Describe what should change on this canvas…"
            rows={3}
            onChange={(event) => onPromptChange(event.target.value)}
            onKeyDown={handleKeyDown}
          />
        </div>
        <div className="composer__controls">
          <span className="composer__hint">Enter to send · Shift+Enter for newline · / for commands</span>
          <button className="btn btn--primary btn--sm" onClick={() => onPromptSubmit()} disabled={isSending || !prompt.trim()}>
            {isSending ? 'Sending…' : 'Send'}
          </button>
        </div>
      </footer>
    </aside>
  );
}
