# Excalix — Full End-to-End Plan

> AI-powered diagramming workstation: Excalidraw canvas + AI chat in an Electron
> desktop app, controlled via MCP.

---

## 0. Oracle Review — Critical Findings

This plan was reviewed by GPT-5.2 Pro acting as senior architect + frontend
designer. The following critical issues were identified and incorporated:

1. **Bidirectional sync is broken** — mcp_excalidraw currently only syncs
   server→canvas. User edits in Excalidraw are NOT pushed back to the server
   unless the user clicks "Sync to Backend." This means `describe_scene`,
   `update_element`, and all server-side tools operate on stale state. **Must
   fix: auto-sync canvas→server.**
2. **Security** — The canvas server runs `cors()` wide-open and has no auth. Any
   website or local process can mutate canvas state via localhost. **Must fix:
   per-instance auth token + bind to 127.0.0.1 + remove open CORS.**
3. **Multi-tab architecture** — Spawning one Express server per tab
   (port-per-tab) is wasteful and fragile. **Changed to: single server +
   document namespaces.**
4. **Export/screenshot pipeline is fragile** — `export_to_image` and
   `get_canvas_screenshot` return 503 if no WS client is connected. Background
   tabs or fresh resume flows will fail. **Must fix: active-tab constraint +
   clear UX, or hidden offscreen client.**
5. **Pi SDK auth scope** — Pointing at `~/.pi/agent/auth.json` risks corrupting
   the user's pi CLI credentials. **Changed to: app-scoped storage with optional
   import from ~/.pi.**
6. **Frontend gaps** — Missing canvas-awareness in chat (selection bridge), tool
   rail verbosity modes, message list virtualization, and long-session
   ergonomics (search, jump, copy).

All findings are integrated into the sections below.

---

## 1. Architecture Overview

```
┌─ Electron App ──────────────────────────────────────────────────────┐
│                                                                      │
│  Main Process (Node.js)                                              │
│  ┌─────────────────────┐    ┌───────────────────────────────────┐   │
│  │ Pi Agent Session(s)  │    │ mcp_excalidraw Canvas Server      │   │
│  │ (pi SDK)             │    │ (single process, multi-document)  │   │
│  │                      │    │                                   │   │
│  │ • createAgentSession │    │ • Express on 127.0.0.1:<port>    │   │
│  │ • AuthStorage (app-  │    │ • Per-instance auth token         │   │
│  │   scoped, not ~/.pi) │    │ • REST: /api/docs/:docId/...     │   │
│  │ • SessionManager     │    │ • WS: rooms keyed by docId       │   │
│  │ • Explicit Resource  │    │ • Bidirectional sync (auto)       │   │
│  │   Loader (bundled)   │    │ • Image export pipeline           │   │
│  └──────────┬───────────┘    └──────────┬────────────────────────┘   │
│             │                            │                           │
│  Pi custom tools call REST API directly  │                           │
│  (no MCP stdio process needed)           │                           │
│                                                                      │
│  ═══════════════════════ IPC Bridge ═══════════════════════════════  │
│                                                                      │
│  Renderer Process (Chromium)                                         │
│  ┌────────────────────────────────────────────────────────────────┐  │
│  │  Tab Bar [Architecture ×] [ER Diagram ×] [+]                  │  │
│  │  ┌─────────────────────┐ ┃ ┌──────────────────────────────┐   │  │
│  │  │                     │ ┃ │                              │   │  │
│  │  │    Chat Panel       │◄┃►│     Excalidraw Canvas        │   │  │
│  │  │    (React)          │ ┃ │     (iframe → :port/?doc=X)  │   │  │
│  │  │                     │ ┃ │                              │   │  │
│  │  │  • Message stream   │ ┃ │  • Bidirectional WS sync     │   │  │
│  │  │  • Activity Rail    │ ┃ │  • Real-time AI updates      │   │  │
│  │  │  • Selection bridge │ ┃ │  • Auto canvas→server sync   │   │  │
│  │  │  • Canvas-awareness │ ┃ │  • Screenshot for AI vision  │   │  │
│  │  │                     │ ┃ │                              │   │  │
│  │  └─────────────────────┘ ┃ └──────────────────────────────┘   │  │
│  │        (collapsible)     ┃          (collapsible)              │  │
│  └────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────┘
```

### Key Decision: iframe vs Direct Embed for Excalidraw

**Recommendation: iframe the mcp_excalidraw canvas server.**

Rationale:

- mcp_excalidraw's frontend (`App.tsx`) already handles all WebSocket message
  types, element conversion, image export callbacks, Mermaid conversion,
  viewport control, and sync. Reimplementing this as a direct embed would mean
  rewriting ~500 lines of battle-tested WS logic.
- The canvas server's REST API is what the MCP server talks to. If we embed
  `<Excalidraw>` directly, we'd need to reimplement the entire Express server's
  state management inside Electron's renderer.
- iframe isolation prevents React version conflicts (mcp_excalidraw uses React
  18, our chat UI can use whatever).
- We communicate with the iframe via `postMessage` for theme sync, selection
  bridge, etc.

**Security hardening (from oracle review):**

- The iframe runs on `http://127.0.0.1:<port>` (not `localhost` — avoids IPv6
  ambiguity)
- Per-instance auth token generated at startup, required on all REST + WS
  connections
- CSP in renderer must explicitly allow `frame-src http://127.0.0.1:<port>`
- `postMessage` must use exact origin (`http://127.0.0.1:<port>`), never `"*"`
- iframe must validate `event.origin` on all incoming messages
- Open CORS removed from canvas server; replaced with explicit origin allowlist
- `webContents.setWindowOpenHandler(() => ({ action: "deny" }))` to prevent
  navigation

**Future upgrade path:** If iframe performance becomes an issue (Excalidraw jank
affecting chat), swap to Electron `BrowserView` for true process isolation. The
integration boundary (CanvasBridge abstraction) is designed to make this swap
non-breaking.

### Key Decision: MCP Connection Method

**Recommendation: stdio (spawn MCP server as child process).**

Rationale:

- This is exactly how MCP is designed to work — the MCP spec uses stdio
  transport as the primary protocol.
- The pi SDK doesn't have built-in MCP client support. Instead, we spawn the MCP
  server as a child process and connect pi's tool calls to it.
- Actually, looking at this more carefully: **pi doesn't natively consume MCP
  servers**. Pi has its own tool system. So we have two options:

**Option A: Bridge MCP tools into pi custom tools (Recommended)**

- Parse the 26 MCP tool definitions from mcp_excalidraw
- Create pi `ToolDefinition` wrappers that call the canvas server's REST API
  directly
- This avoids needing the MCP server process entirely — the canvas server alone
  is sufficient
- Pi's tools call `http://localhost:3000/api/...` directly

**Option B: Use the MCP server via stdio + MCP client**

- Spawn the MCP server, connect via `@modelcontextprotocol/sdk` client
- Route pi tool calls through the MCP client
- More complex, but preserves the MCP abstraction

**We go with Option A** — it's simpler and the REST API is already fully
functional. The MCP server is just a wrapper around HTTP calls anyway. We create
pi custom tools that hit the canvas REST API directly.

**Schema drift mitigation (from oracle review):** Rather than hand-coding 26 pi
`ToolDefinition`s, we treat `mcp_excalidraw/src/index.ts` as the source of
truth:

- At build time, run the MCP server's `tools/list` via stdio and emit a JSON
  schema artifact
- Generate TypeBox schemas + tool wrappers from that artifact
- This keeps REST-direct simplicity while preventing schema drift
- Tools must pass `signal` (AbortController) to `fetch` for proper cancellation

---

## 2. Tech Stack

| Layer              | Technology                                                                   |
| ------------------ | ---------------------------------------------------------------------------- |
| Desktop shell      | Electron (via electron-vite), frameless window with `hiddenInset` title bar  |
| Frontend framework | React 18 + TypeScript                                                        |
| Build tool         | Vite                                                                         |
| Canvas             | mcp_excalidraw canvas server (Express + WS + Excalidraw React) in iframe     |
| AI agent           | pi SDK (`@mariozechner/pi-coding-agent`)                                     |
| AI ↔ Canvas       | Custom pi tools → Canvas REST API (localhost:3000)                           |
| Chat rendering     | React + react-markdown + remark-gfm + rehype-highlight                       |
| Split pane         | allotment (React split pane library)                                         |
| Typography         | JetBrains Mono (machine voice) + DM Sans (human voice) — bundled             |
| Theming            | CSS custom properties (dark/light), `data-theme` attribute, system detection |
| Distribution       | electron-builder (macOS .dmg/.app)                                           |

---

## 3. Project Structure

```
excalix/
├── electron.vite.config.ts          # electron-vite config
├── package.json
├── tsconfig.json
│
├── src/
│   ├── main/                         # Electron main process
│   │   ├── index.ts                  # App entry, window creation, security hardening
│   │   ├── canvas-server.ts          # Start/stop mcp_excalidraw canvas server (single instance)
│   │   ├── canvas-bridge.ts          # Abstraction layer (iframe today, BrowserView later)
│   │   ├── agent.ts                  # Pi SDK session management (app-scoped storage)
│   │   ├── tools/                    # Pi custom tools (REST API wrappers)
│   │   │   ├── index.ts              # Export all tools (generated from MCP schema at build time)
│   │   │   ├── element-tools.ts      # create, update, delete, query, get, batch, duplicate
│   │   │   ├── layout-tools.ts       # align, distribute, group, ungroup, lock, unlock
│   │   │   ├── scene-tools.ts        # describe_scene, get_canvas_screenshot
│   │   │   ├── file-tools.ts         # export_scene, import_scene, export_to_image
│   │   │   ├── state-tools.ts        # clear_canvas, snapshot, restore
│   │   │   ├── viewport-tools.ts     # set_viewport
│   │   │   └── guide-tools.ts        # read_diagram_guide, create_from_mermaid
│   │   ├── ipc-handlers.ts           # IPC channel handlers (renderer ↔ main)
│   │   ├── ipc-batcher.ts            # Batch pi events before sending to renderer (16-50ms)
│   │   ├── session-store.ts          # Session + canvas state persistence (atomic writes)
│   │   └── menu.ts                   # macOS menu bar
│   │
│   ├── preload/                      # Electron preload scripts
│   │   └── index.ts                  # Expose IPC API to renderer
│   │
│   └── renderer/                     # Electron renderer (React app)
│       ├── index.html
│       ├── main.tsx                  # React entry
│       ├── App.tsx                   # Root layout
│       ├── components/
│       │   ├── ChatPanel/
│       │   │   ├── ChatPanel.tsx      # Main chat container
│       │   │   ├── MessageList.tsx    # Scrollable message list
│       │   │   ├── ChatMessage.tsx    # Single message (user/assistant)
│       │   │   ├── ToolCallCard.tsx   # Collapsible tool call display
│       │   │   ├── ChatInput.tsx      # Text input + send button
│       │   │   └── StreamingIndicator.tsx
│       │   ├── CanvasPanel/
│       │   │   └── CanvasPanel.tsx    # iframe wrapper for canvas server
│       │   ├── Layout/
│       │   │   ├── SplitLayout.tsx    # Resizable split pane
│       │   │   └── TitleBar.tsx       # Custom title bar (if frameless)
│       │   ├── Settings/
│       │   │   ├── SettingsDialog.tsx # Model selection, API keys, theme
│       │   │   └── ModelPicker.tsx    # Provider + model selector
│       │   ├── TabBar/
│       │   │   └── TabBar.tsx         # Multiple canvas tabs
│       │   └── StatusBar/
│       │       └── StatusBar.tsx      # Connection status, model info
│       ├── hooks/
│       │   ├── useAgent.ts            # Agent session state + IPC
│       │   ├── useTheme.ts            # Dark/light theme management
│       │   └── useCanvasTabs.ts       # Multi-tab canvas state
│       ├── styles/
│       │   ├── theme.css              # CSS custom properties
│       │   ├── dark.css
│       │   ├── light.css
│       │   └── chat.css
│       └── lib/
│           ├── ipc.ts                 # Type-safe IPC client
│           └── types.ts               # Shared types
│
├── resources/                         # App resources
│   ├── icon.icns                     # macOS app icon
│   └── excalidraw-skill/             # Bundled skill (from mcp_excalidraw)
│       └── SKILL.md
│
├── excalidraw/                       # Reference: excalidraw source (git submodule/clone)
├── mcp_excalidraw/                   # Reference: mcp_excalidraw source (git submodule/clone)
└── pi-mono/                          # Reference: pi source (git submodule/clone)
```

---

## 4. Component Design

### 4.1 Main Process: Canvas Server Management (`canvas-server.ts`)

```typescript
// Responsibilities:
// - Build mcp_excalidraw if not already built
// - Start ONE canvas server on an ephemeral port (never hardcode 3000)
// - Bind to 127.0.0.1 only (not 0.0.0.0, not localhost)
// - Generate per-instance auth token (crypto.randomUUID)
// - Health check loop until server responds on /health
// - Graceful shutdown on app quit (SIGTERM → wait 5s → SIGKILL)
// - PID tracking for crash recovery (kill orphans on startup)

interface CanvasServer {
  port: number;
  process: ChildProcess;
  pid: number;
  authToken: string; // Required on all REST + WS requests
  status: "starting" | "ready" | "error" | "stopped";
  documents: Set<string>; // Active docIds
}
```

### 4.1.1 Bidirectional Sync (Critical — from oracle review)

**Problem:** mcp_excalidraw currently only syncs server→canvas via WebSocket.
User edits in Excalidraw are NOT pushed back to the server. This means all
server-side tools (`describe_scene`, `update_element`, `query_elements`) operate
on **stale state** after the user manually edits the canvas.

**Required patch to mcp_excalidraw frontend (`App.tsx`):**

```typescript
// Add to App.tsx: auto-sync canvas→server on user edits
// Excalidraw's onChange fires on every edit. Debounce to avoid flooding.

const syncTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

const handleChange = (elements: readonly ExcalidrawElement[]) => {
  // Debounce: sync 500ms after last edit
  if (syncTimeoutRef.current) clearTimeout(syncTimeoutRef.current);
  syncTimeoutRef.current = setTimeout(() => {
    const activeElements = elements.filter((el) => !el.isDeleted);
    fetch(`/api/docs/${docId}/elements/sync`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${authToken}`,
      },
      body: JSON.stringify({
        elements: activeElements,
        timestamp: new Date().toISOString(),
      }),
    });
  }, 500);
};

// In <Excalidraw>: onChange={handleChange}
```

**Authority model:** Server is authoritative for tool-driven mutations. Canvas
is authoritative for user edits. On conflict (both edit same element within
debounce window), **last-write-wins** with server timestamp. This is acceptable
for single-user.

**What this fixes:**

- `describe_scene` always returns current state (including user's manual edits)
- `update_element` won't silently overwrite user changes
- `get_canvas_screenshot` matches what the server knows about
- Session restore is always consistent

### 4.2 Main Process: Pi Agent (`agent.ts`)

```typescript
// Responsibilities:
// - Initialize pi SDK with explicit ResourceLoader (not DefaultResourceLoader)
// - App-scoped storage: electron app.getPath("userData")/excalix-agent/
//   ├── auth.json          (credentials — NOT ~/.pi/agent/auth.json)
//   ├── settings.json
//   └── sessions/          (pi session .jsonl + .excalidraw.json)
// - Register custom excalidraw tools (REST API → canvas server)
// - Bundle excalidraw-skill deterministically from app resources
// - Forward events to renderer via IPC (batched every 16-50ms)
// - Handle session persistence (SessionManager.create)
// - Save canvas state alongside session state
// - Share AuthStorage + ModelRegistry across all tabs (singleton)

// Key: each tab gets its own agent session (independent conversation)
// but all sessions share the same AuthStorage, ModelRegistry, and canvas server

// First-run flow:
// 1. Check if app-scoped auth.json exists
// 2. If not, offer "Import from pi CLI" button (copies ~/.pi/agent/auth.json)
// 3. Or prompt for API key / OAuth login
// 4. Never write to ~/.pi/agent/ — app-scoped only
```

### 4.3 Main Process: Custom Tools (`tools/`)

Instead of using the MCP server, we create pi ToolDefinitions that call the
canvas REST API directly. This is simpler and more reliable.

```typescript
// Example: element-tools.ts
const createElementTool: ToolDefinition = {
  name: "create_element",
  label: "Create Element",
  description: "Create a new Excalidraw element...",
  parameters: Type.Object({
    type: Type.String({ enum: [...] }),
    x: Type.Number(),
    y: Type.Number(),
    // ... (mirror mcp_excalidraw's schema)
  }),
  execute: async (toolCallId, params, onUpdate, ctx, signal) => {
    const res = await fetch(`http://localhost:${port}/api/elements`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = await res.json();
    return {
      content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      details: {},
    };
  },
};
```

All 26 tools from mcp_excalidraw get wrapped this way. The
`get_canvas_screenshot` tool returns an image content block for vision models.

### 4.4 Frontend Design Philosophy

The chat panel is the primary interaction layer. Most AI chat UIs feel like
generic slop — bloated cards, gratuitous padding, rounded-everything, purple
gradients. Excalix must feel like a **precision instrument**, not a chatbot
widget.

#### Aesthetic Direction: "Technical Cartography"

The concept: Excalidraw is about hand-drawn, sketchy diagrams. The chat panel
should feel like the **architect's notebook** sitting next to the drafting
table. Think: the marginal notes in an engineering journal, the annotations on a
blueprint, the command log of a plotting machine.

This is NOT a chatbot. It's a **command surface for a drawing instrument**.

**Core aesthetic principles:**

- **Density over decoration** — information-rich, no wasted space. Every pixel
  earns its place.
- **Monospaced meets humanist** — Use a monospaced font for tool activity (the
  "machine voice") and a clean humanist sans for conversational text (the "human
  voice"). The contrast between these two voices IS the design.
- **Restraint as luxury** — No avatars, no speech bubbles, no rounded message
  cards. Messages are separated by whitespace and subtle typographic hierarchy
  alone.
- **Activity as texture** — Tool calls aren't hidden interruptions — they're the
  heartbeat. Show them as a compact, rhythmic log that makes the AI's work feel
  tangible and alive, like watching a CNC machine execute instructions.

#### Typography

Two font voices, carefully paired:

| Role                                          | Font                                                                  | Weight  | Size                                   |
| --------------------------------------------- | --------------------------------------------------------------------- | ------- | -------------------------------------- |
| **Machine voice** (tool calls, system, code)  | `Berkeley Mono` or `JetBrains Mono` — fall back to `SF Mono`, `Menlo` | 400     | 12-13px                                |
| **Human voice** (conversation text, markdown) | `Söhne` or `Untitled Sans` — fall back to `DM Sans`, `-apple-system`  | 400/600 | 14-15px                                |
| **Labels & captions**                         | Same as machine voice                                                 | 500     | 11px, letter-spacing +0.5px, uppercase |

Never use Inter, Roboto, or Arial anywhere in the app.

#### Message Flow Design

Messages render as a **continuous vertical stream** — no cards, no bubbles, no
containers. Differentiation comes from **indentation, color, and typography**
only.

```
┌─ Chat Panel ─────────────────────────────────────┐
│                                                   │
│  Draw a system architecture with three            │  ← user: normal weight, flush left
│  microservices connected to a database            │
│                                                   │
│  I'll create that architecture diagram.           │  ← assistant: slightly lighter color
│  Let me set up the layout first.                  │
│                                                   │
│  ┊ batch_create_elements              3 elements  │  ← tool: monospaced, indented with
│  ┊ set_viewport                     fit to view   │     a thin left-border "rail"
│  ┊ get_canvas_screenshot                 ✓ 1.2s   │
│                                                   │
│  The diagram is ready. I've placed three          │  ← assistant continues
│  service boxes connected to a shared              │
│  PostgreSQL database with labeled arrows.         │
│                                                   │
│  ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─   │  ← turn separator (dashed, very faint)
│                                                   │
│  Can you add a load balancer in front?            │  ← next user message
│                                                   │
│                                                   │
│                                                   │
│┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄│
│  │ Type a message...                         ⌘⏎  │  ← input area: minimal, single line
│  │                                    ▪ sonnet-4  │     that grows. model shown as tag.
└───────────────────────────────────────────────────┘
```

#### Tool Call Display — The "Activity Rail"

Tool calls are the most distinctive element. They appear **inline** in the
message flow as a compact, scannable log — NOT as bloated expandable cards.

**Default (collapsed) state — one line per tool:**

```
┊ batch_create_elements              5 elements  ✓
┊ set_viewport                     fit to view   ✓
┊ get_canvas_screenshot                          ⏳
```

Anatomy of a tool line:

- `┊` — thin vertical rail (2px left border, accent color while running, muted
  when done)
- Tool name — monospaced, 12px, muted color
- Summary — right-aligned, concise result (e.g., "5 elements", "fit to view",
  "cleared")
- Status — `⏳` spinning while running, `✓` on success (green), `✗` on error
  (red)
- The whole line is clickable → expands to show params + full result JSON

**Expanded state (on click):**

```
┊ batch_create_elements              5 elements  ✓
┊   ╎ type: rectangle, x: 100, y: 50, text: "Auth Service"
┊   ╎ type: rectangle, x: 300, y: 50, text: "API Gateway"
┊   ╎ type: arrow, startElementId: "auth", endElementId: "api"
┊   ╎ ... +2 more
```

Expansion is subtle — same left rail, slightly deeper indentation, dimmer text.
No card, no shadow, no border. Just more information becoming visible in place.

**Running state animation:** When a tool is executing, its rail pulses with a
subtle glow animation (accent color, 0.5s ease). This creates a "heartbeat"
effect when the AI is working — the user sees activity flowing down the rail.

#### Color System

The color system is **low-contrast by default, high-contrast on interaction**.
The chat panel should feel calm and recessive — the canvas is the star.

```css
/* Dark theme — "ink on dark paper" */
:root[data-theme="dark"] {
  /* Surfaces */
  --chat-bg: #0f1117; /* near-black, not pure black */
  --chat-bg-hover: #161822;
  --chat-divider: #1e2030;

  /* Text hierarchy */
  --text-user: #e1e4ed; /* brightest — your words matter */
  --text-assistant: #b4bac8; /* slightly dimmer — AI is the tool */
  --text-tool: #636d83; /* muted — machine voice recedes */
  --text-tool-name: #818da8; /* slightly brighter than tool body */
  --text-muted: #3d4455; /* timestamps, labels */

  /* Accents */
  --accent-active: #5b9cf5; /* tool rail while running */
  --accent-done: #3d4455; /* tool rail when complete */
  --accent-success: #6bc46d; /* checkmark */
  --accent-error: #e55561; /* error indicator */

  /* Input */
  --input-bg: #161822;
  --input-border: #252838;
  --input-focus-border: #5b9cf5;
}

/* Light theme — "pencil on drafting paper" */
:root[data-theme="light"] {
  --chat-bg: #fafbfc;
  --chat-bg-hover: #f0f2f5;
  --chat-divider: #e8eaef;

  --text-user: #1a1d27;
  --text-assistant: #3d4455;
  --text-tool: #9ba3b5;
  --text-tool-name: #737d94;
  --text-muted: #c4c9d4;

  --accent-active: #2b6dd6;
  --accent-done: #c4c9d4;
  --accent-success: #2a8c3e;
  --accent-error: #d4343e;

  --input-bg: #ffffff;
  --input-border: #e0e3ea;
  --input-focus-border: #2b6dd6;
}
```

#### Input Area

The input is deliberately minimal — a single line that auto-grows to max 6
lines. No toolbar, no formatting buttons, no emoji picker.

```
┌─────────────────────────────────────────────────┐
│  Type a message...                         ⌘⏎   │
│                                     ▪ sonnet-4   │
└─────────────────────────────────────────────────┘
```

- Bottom-anchored, full width
- `⌘⏎` hint for send (fades after first use)
- Model tag (`▪ sonnet-4`) in bottom-right — clickable to change model
- During streaming: input transforms to show `■ Stop` button (Esc also works)
- No "send" button — Enter sends, Shift+Enter for newline. The affordance is
  learned, not shown.

#### Motion & Micro-interactions

**Streaming text:** Characters appear with zero animation — instant append. No
typewriter effect. Speed is the animation.

**Tool rail:** When a tool starts, its line slides in from the left (16px, 150ms
ease-out). The rail border transitions from transparent to accent color. When
complete, rail fades to muted (300ms).

**Message transitions:** New messages fade in (opacity 0→1, 120ms). No slide, no
bounce.

**Panel collapse:** The split pane animates (200ms ease). When chat collapses,
it shrinks to a thin 40px strip showing just the model indicator and an expand
arrow.

**Theme switch:** Cross-fade (200ms) on all color properties via CSS transitions
on custom properties.

#### Empty State

When no conversation exists yet, the chat panel shows a minimal prompt:

```
                    ✎

        What would you like to draw?

      architecture · flowchart · diagram
         wireframe · mind map · ER
```

The `✎` is the Excalidraw pencil glyph. The category words are clickable — each
fills the input with a starter prompt (e.g., "Create an architecture diagram
for..."). They fade out once the first message is sent and never return.

#### Canvas-Awareness in Chat (from oracle review)

The chat panel must not be blind to what's happening on the canvas. Three
bridges:

**1. Selection bridge:** When the user selects elements in Excalidraw, the
canvas iframe sends a `postMessage` with selected element IDs/types. The chat
shows a compact pill above the input:

```
┌─────────────────────────────────────────────┐
│  ◆ 3 selected: rectangle, rectangle, arrow  │  ← faint, dismissible
├─────────────────────────────────────────────┤
│  Align these vertically                     │  ← user prompt
└─────────────────────────────────────────────┘
```

This makes prompts like "align these" or "change the color of these"
unambiguous. The selection context is injected into the prompt automatically.

**2. Anchor links in tool results:** Tool result summaries are clickable —
clicking a tool line that created/modified elements triggers `set_viewport` to
center on those elements and briefly flash-highlight them on the canvas. The
canvas needs a small patch to support
`postMessage({ type: 'excalix:highlight', elementIds: [...] })`.

**3. Inline screenshot thumbnails:** When `get_canvas_screenshot` runs, the
captured image is shown inline in the chat as a small collapsible thumbnail (max
200px tall). This builds trust ("the AI actually looked at the diagram") and
aids debugging.

#### Activity Rail — Verbosity Modes (from oracle review)

The rail has three modes, togglable via a small button or keyboard shortcut:

| Mode                  | Behavior                                                                     | When to use                            |
| --------------------- | ---------------------------------------------------------------------------- | -------------------------------------- |
| **Compact** (default) | One line per tool, as described above                                        | Normal use                             |
| **Quiet**             | All tools in a turn collapse to a single line: `AI updated canvas (5 ops) ✓` | When watching the canvas, not the chat |
| **Debug**             | Auto-expand all tool params + results, show raw JSON + timing                | Debugging tool issues                  |

#### Long-Session Ergonomics (from oracle review)

Sessions can get long. The chat needs:

- **Search** (Cmd+F scoped to chat panel) — highlights matches in message text
- **Jump shortcuts** — "Jump to last user message" / "Jump to last error" via
  keyboard or context menu
- **Copy affordances** — right-click assistant message → "Copy as Markdown".
  Right-click tool call → "Copy params JSON" / "Copy result JSON"
- **Message list virtualization** — Use `react-virtual` (or `react-window`) to
  render only visible messages. Critical for performance with 100+ messages and
  tool logs. Buffer pi events in main process, send batched IPC updates every
  16-50ms to avoid flooding the renderer.

#### Responsive Behavior

- **Chat panel width 280-400px:** Full layout as described
- **Chat panel width < 280px:** Tool call summaries truncate, timestamps hide
- **Chat panel collapsed (40px):** Shows only vertical model tag + expand arrow
- **Canvas panel collapsed:** Chat takes full width, behaves like a standalone
  chat

### 4.5 Canvas Panel & iframe Integration

```typescript
// CanvasPanel.tsx — iframe wrapper
// - Renders <iframe src={`http://127.0.0.1:${port}/?docId=${docId}&token=${token}`} />
// - Communicates via postMessage with EXACT origin (never "*"):
//     const origin = `http://127.0.0.1:${port}`;
//     iframe.contentWindow.postMessage({ type: 'excalix:theme', theme }, origin);
// - iframe validates event.origin before processing
// - postMessage protocol:
//     excalix:theme         { theme: 'dark' | 'light' }
//     excalix:highlight     { elementIds: string[] }         → flash-highlight elements
//     excalix:selection     { elementIds: string[], types: string[] }  → canvas→chat
//     excalix:ready         {}                                → iframe finished loading
// - Handles iframe load/error states with a branded loading screen
// - Shows connection status dot (synced with canvas server health)
```

**Canvas loading state:** While the canvas server boots (1-2s), show a
dark/light surface with a subtle pulsing Excalidraw logo outline — hand-drawn
style, animated with SVG stroke-dashoffset.

**Canvas header:** The mcp_excalidraw default header (with "Sync to Backend"
button etc.) must be hidden inside Excalix. Patch the frontend to detect
`window.parent !== window` (or a URL param `?embedded=true`) and hide the header
chrome. The sync button is no longer needed since sync is now automatic.

### 4.6 Split Layout

The split pane is the spatial backbone. It uses `allotment` for resize, with
these behaviors:

```
┌──────────┬──────────────────────────────────┐
│          │                                  │
│   Chat   │           Canvas                 │
│  (35%)   │           (65%)                  │
│          │                                  │
│          │                                  │
└──────────┴──────────────────────────────────┘
```

- **Default ratio:** 35% chat / 65% canvas
- **Min widths:** Chat 240px, Canvas 400px
- **Divider:** 1px border, no visible handle. On hover: 3px wide, accent color.
  Cursor: `col-resize`.
- **Double-click divider:** Collapses the smaller panel
- **Collapsible from either side:** Arrow buttons on divider edge
- **Swap sides:** Via View menu or keyboard shortcut (Cmd+Shift+F — "flip")
- **State persisted** to localStorage

### 4.7 Tab Bar

The tab bar sits above the split layout. It follows the same typographic system:

```
┌─────────────────────────────────────────────────────────┐
│  Architecture ×  │  ER Diagram ×  │  +                   │
├─────────────────────────────────────────────────────────┤
│                         ...                              │
```

- Tabs use the machine-voice font (monospaced, 12px)
- Active tab: brighter text + bottom border accent
- Hover: subtle bg shift
- Close button (`×`) appears on hover only
- `+` for new tab — always visible at end
- Double-click tab name to rename
- Drag to reorder (stretch goal)

### 4.8 Renderer: Tab System — Single Server, Multi-Document

**Architecture change (from oracle review):** Instead of spawning one Express
server per tab (wasteful, fragile), we run a **single canvas server** with
document namespaces.

```typescript
// Single server process manages all documents
// REST API: /api/docs/:docId/elements, /api/docs/:docId/elements/batch, etc.
// WS: clients join a room keyed by docId on connection
// iframe loads: http://127.0.0.1:<port>/?docId=<id>&token=<authToken>

interface Tab {
  id: string;
  name: string; // User-editable tab name
  docId: string; // Document namespace on canvas server
  sessionId: string; // Pi session ID
  status: "loading" | "ready" | "error";
}

// This requires patching mcp_excalidraw:
// 1. server.ts: namespace all routes under /api/docs/:docId/
//    - elements Map becomes Map<docId, Map<elementId, Element>>
//    - WS clients track which docId they belong to
//    - broadcasts scoped to docId room
// 2. frontend App.tsx: read docId from URL params
//    - connect to WS with docId in handshake
//    - all API calls include docId in path
// 3. Auth: token required in query param + Authorization header
```

**Tab switching behavior:**

- Each tab has its own iframe instance (`/?docId=X`) — all served from the same
  server
- Only the active tab's iframe is visible; background iframes remain connected
  (WS keepalive) but are hidden (`display: none`)
- This keeps export/screenshot working for the active tab
- **Export constraint:** `get_canvas_screenshot` and `export_to_image` only work
  on the active tab. Pi tools for these return a clear error for background
  tabs. The UX should surface this: "Switch to this tab to take a screenshot."

**Alternative for memory optimization (v2):**

- Keep only the active tab's iframe alive
- On tab switch: save canvas state, destroy old iframe, create new one
- Trade-off: loses undo history per tab, slower tab switches

---

## 5. IPC Protocol

Communication between renderer and main process:

```typescript
// renderer → main (invoke)
'agent:prompt'          (text: string) → void
'agent:abort'           () → void
'agent:new-session'     () → void
'agent:resume-session'  (sessionId: string) → void
'agent:list-sessions'   () → SessionInfo[]
'agent:set-model'       (provider: string, model: string) → void
'agent:get-models'      () → ModelInfo[]
'settings:get'          () → Settings
'settings:set'          (settings: Partial<Settings>) → void
'settings:get-auth'     () → AuthInfo
'canvas:new-tab'        () → Tab
'canvas:close-tab'      (tabId: string) → void
'canvas:export-png'     (tabId: string, filePath: string) → void
'canvas:export-svg'     (tabId: string, filePath: string) → void
'canvas:save'           (tabId: string) → void          // Save .excalidraw
'canvas:save-as'        (tabId: string) → void          // Save as dialog
'canvas:open'           () → void                        // Open .excalidraw file
'theme:set'             (theme: 'dark' | 'light') → void

// main → renderer (events via IPC send)
'agent:event'           (event: AgentSessionEvent)       // Streamed events
'agent:status'          (status: AgentStatus)
'canvas:status'         (tabId: string, status: CanvasStatus)
'theme:changed'         (theme: 'dark' | 'light')
```

---

## 6. Theming

**Consistent dark/light theme across the entire app.**

Three rendering contexts to theme:

1. **Electron chrome** — custom title bar + tab bar (frameless window on macOS
   for visual cohesion)
2. **Chat panel** — React components using CSS custom properties
3. **Excalidraw canvas** — inside iframe, themed via `postMessage`

### Approach:

- CSS custom properties defined in Section 4.4's color system
- `data-theme="dark|light"` attribute on `<html>`
- System theme detection via `prefers-color-scheme` media query (when set to
  "system")
- Theme communicated to Excalidraw iframe via
  `postMessage({ type: 'excalix:theme', theme })`
- Excalidraw supports `theme: 'dark'` natively in appState
- Theme transition: 200ms cross-fade on all `--*` custom properties via
  `transition: color 200ms, background-color 200ms`
- Persisted to settings

### Frameless Window (macOS)

To achieve visual cohesion between the tab bar, chat, and canvas:

- Electron window created with `titleBarStyle: 'hiddenInset'` (keeps traffic
  lights, removes title)
- Custom drag region at top of window (CSS `-webkit-app-region: drag`)
- Tab bar sits in the title bar area, to the right of traffic lights
- This eliminates the jarring visual break between system chrome and app content

### Color Tokens

Full color system defined in Section 4.4 (Chat Panel Design). Key principle: the
chat panel uses a **near-black** dark bg (`#0f1117`) and **off-white** light bg
(`#fafbfc`) — never pure `#000000` or `#ffffff` — to maintain warmth and reduce
eye strain.

The canvas (Excalidraw) uses its own dark/light theme which has slightly
different values. That's fine — the iframe boundary creates a natural visual
separation. The divider between chat and canvas acts as the "seam" between two
materials.

---

## 7. Session Persistence & Canvas State

When a session is saved, we store both the conversation AND the canvas state in
**app-scoped storage**:

```
~/Library/Application Support/Excalix/excalix-agent/sessions/
  ├── <session-id>.jsonl              # Pi session (conversation history)
  ├── <session-id>.excalidraw.json    # Full canvas state (elements + appState + files)
  └── <session-id>.checkpoint.json    # Integrity metadata
```

### Checkpoint file (from oracle review):

```json
{
  "sessionId": "abc123",
  "docId": "tab-1",
  "timestamp": "2026-02-13T22:00:00Z",
  "appVersion": "0.1.0",
  "schemaVersion": 1,
  "lastCanvasRevision": 42,
  "elementCount": 15
}
```

On resume, verify all three files exist and schema versions match. If mismatch,
recover gracefully (load what we can, warn user).

### Auto-save behavior:

- Canvas state auto-saved every 30 seconds and on session switch/close
- Conversation auto-saved by pi's SessionManager (built-in)
- **Atomic writes:** Write to `*.tmp` then rename (prevents corruption on crash)
- **Full Excalidraw payload:** Save `elements` + `appState` + `files` (for
  embedded images), not just elements

### Resume flow:

1. User selects "Resume Session" from session list
2. Main process loads pi session via `SessionManager.open(path)`
3. Main process reads checkpoint, validates schema version
4. Main process loads matching `.excalidraw.json`
5. Canvas server creates document namespace, imports elements via
   `POST /api/docs/:docId/elements/sync`
6. Chat panel shows conversation history
7. User continues where they left off

### State consistency (from oracle review):

With bidirectional auto-sync (Section 4.1.1), the server always has current
state. So we save from the server side (which includes both AI and user edits).
No more "two sources of truth" problem — the server IS the source of truth, and
the canvas auto-syncs to it.

---

## 8. Settings

Accessible via gear icon in chat panel or Cmd+, shortcut.

```typescript
interface ExcalixSettings {
  // AI
  provider: string; // e.g., "anthropic"
  model: string; // e.g., "claude-sonnet-4-20250514"
  thinkingLevel: string; // off, minimal, low, medium, high, xhigh

  // Appearance
  theme: "dark" | "light" | "system";
  chatPosition: "left" | "right";
  splitRatio: number; // 0-1, default 0.35

  // Agent
  systemPromptAppend: string; // Custom text appended to system prompt
  enabledSkills: string[]; // Which skills are active
  enablePiTools: boolean; // Whether read/write/edit/bash are available
  toolRailMode: "compact" | "quiet" | "debug"; // Activity Rail verbosity

  // Files
  autoSaveInterval: number; // seconds, default 30
  recentFiles: string[]; // Last opened .excalidraw files
}
```

---

## 9. File Operations

### Save/Load .excalidraw files:

- **Cmd+S**: Save current canvas to file (shows Save dialog if new)
- **Cmd+Shift+S**: Save As
- **Cmd+O**: Open .excalidraw file
- Recent files in File menu

### Export:

- **File → Export as PNG**: Triggers `export_to_image` via canvas server
- **File → Export as SVG**: Same, SVG format
- Both show native Save dialog for file location

### Drag & drop:

- Drop `.excalidraw` file onto window → opens in new tab

---

## 10. macOS Menu Bar

```
Excalix
├── About Excalix
├── Settings...              (Cmd+,)
├── Quit                     (Cmd+Q)

File
├── New Tab                  (Cmd+T)
├── Open...                  (Cmd+O)
├── Save                     (Cmd+S)
├── Save As...               (Cmd+Shift+S)
├── Export as PNG...
├── Export as SVG...
├── Close Tab                (Cmd+W)
├── Recent Files →

Edit
├── Undo                     (Cmd+Z)
├── Redo                     (Cmd+Shift+Z)

View
├── Toggle Chat Panel        (Cmd+B)
├── Toggle Canvas Panel
├── Swap Panels
├── Dark Theme / Light Theme (Cmd+Shift+T)

Session
├── New Session
├── Resume Session →
```

---

## 11. Implementation Phases

### Phase 0: mcp_excalidraw Fork & Patches 

The oracle review revealed that mcp_excalidraw needs significant patches before
it can serve as Excalix's canvas backend. This is prerequisite work.

- [ ] Fork mcp_excalidraw into `excalix/canvas-server/` (or maintain as a
      patched dependency)
- [ ] **Multi-document namespaces:** Refactor `server.ts` — `elements` Map
      becomes `Map<docId, Map<elementId, Element>>`. All routes under
      `/api/docs/:docId/`. WS clients join docId rooms. Broadcasts scoped to
      room.
- [ ] **Auth token:** Generate random token on startup. Require
      `Authorization: Bearer <token>` on all REST endpoints. Validate token on
      WS handshake (query param).
- [ ] **Bind 127.0.0.1:** Change default HOST. Remove open `cors()`, replace
      with explicit origin allowlist.
- [ ] **Bidirectional auto-sync:** Add `onChange` handler in `App.tsx` that
      debounces (500ms) and POSTs to `/api/docs/:docId/elements/sync`.
- [ ] **Embedded mode:** Detect `?embedded=true` or `window.parent !== window`
      in frontend — hide header chrome (Sync button, Clear button, status bar).
- [ ] **Selection bridge:** On Excalidraw selection change, `postMessage`
      selected element IDs to parent.
- [ ] **Highlight support:** Listen for
      `postMessage({ type: 'excalix:highlight', elementIds })` — briefly
      flash-highlight those elements.
- [ ] **Theme bridge:** Listen for
      `postMessage({ type: 'excalix:theme', theme })` — apply to Excalidraw
      appState.
- [ ] **DocId from URL:** Frontend reads `?docId=X` from URL params, includes in
      WS handshake, scopes all API calls.
- [ ] Test: verify all 26 MCP tools still work against the patched server.

### Phase 1: Electron Foundation

- [ ] Initialize electron-vite project with frameless `hiddenInset` window
- [ ] Set up project structure (main/preload/renderer)
- [ ] Canvas server management: start patched server, ephemeral port, auth
      token, health check
- [ ] Basic split layout with allotment (chat left, canvas iframe right)
- [ ] iframe loads
      `http://127.0.0.1:<port>/?docId=default&token=<token>&embedded=true`
- [ ] Verify Excalidraw renders, theme bridge works, selection bridge works
- [ ] Basic IPC bridge (main ↔ renderer)
- [ ] Security hardening: CSP, `setWindowOpenHandler`, postMessage origin
      validation

### Phase 2: AI Integration 

- [ ] Pi SDK integration: explicit ResourceLoader (not DefaultResourceLoader)
- [ ] App-scoped storage: `app.getPath("userData")/excalix-agent/`
- [ ] Auth flow: check app-scoped auth → offer import from `~/.pi` → or prompt
      for key
- [ ] Build-time tool schema generation from MCP `tools/list`
- [ ] Create all 26 custom tools (REST API wrappers with auth token,
      AbortSignal)
- [ ] Bundle excalidraw-skill from app resources
- [ ] IPC event forwarding with batching (16-50ms)
- [ ] Basic chat: input → `agent:prompt` IPC → stream response → render text

### Phase 3: Chat Panel — "Technical Cartography" 

- [ ] Two-voice typography: JetBrains Mono + DM Sans, bundled fonts
- [ ] Continuous stream layout (no cards, no bubbles)
- [ ] Activity Rail: tool call display with status, summary, collapsible detail
- [ ] Rail pulse animation (accent glow while running)
- [ ] Markdown rendering (react-markdown + remark-gfm + rehype-highlight)
- [ ] Streaming text (instant append, no typewriter)
- [ ] Inline screenshot thumbnails for `get_canvas_screenshot`
- [ ] Selection pill above input (from canvas selection bridge)
- [ ] Stop button during streaming (Esc or click)
- [ ] Empty state (pencil glyph + category starters)
- [ ] Message list virtualization (react-virtual)

### Phase 4: Theming & Layout 
- [ ] Dark/light color system (CSS custom properties from Section 4.4)
- [ ] Theme toggle + system theme detection (`prefers-color-scheme`)
- [ ] Theme sync to canvas iframe via postMessage
- [ ] 200ms cross-fade transitions
- [ ] Collapsible panels (40px collapsed strip)
- [ ] Resizable split pane with min widths
- [ ] Layout persistence to localStorage
- [ ] Activity Rail verbosity modes (compact/quiet/debug)

### Phase 5: Session & File Management 

- [ ] Session persistence: pi SessionManager + `.excalidraw.json` +
      `checkpoint.json`
- [ ] Atomic writes (`.tmp` → rename)
- [ ] Full Excalidraw payload (elements + appState + files)
- [ ] Resume session: restore conversation + canvas state + verify checkpoint
- [ ] Auto-save (30s interval + on switch/close)
- [ ] Save/Load `.excalidraw` files via OS dialogs
- [ ] PNG/SVG export via canvas server pipeline
- [ ] Recent files list

### Phase 6: Tabs & Settings 

-  [ ] Tab bar (monospaced font, active indicator, close on hover, rename on
      double-click)
- [ ] Each tab = docId namespace + pi session
- [ ] New tab → create doc namespace + fresh session
- [ ] Settings dialog: model, theme, tool rail mode, system prompt append,
      skills toggle
- [ ] Model picker from available pi models (shared AuthStorage + ModelRegistry)
- [ ] Long-session ergonomics: Cmd+F search in chat, jump to last error, copy
      affordances

### Phase 7: Distribution & Polish 

- [ ] macOS menu bar (full menu from Section 10)
- [ ] Keyboard shortcuts (Cmd+T, Cmd+W, Cmd+B, Cmd+Shift+F, etc.)
- [ ] electron-builder config for macOS `.dmg`/`.app`
- [ ] `npm start` dev workflow
- [ ] Error handling: canvas server crash recovery, agent errors, network issues
- [ ] Performance audit: IPC batching, virtualization, large diagram stress test
- [ ] First-run experience: welcome screen, auth setup, import from pi

---

## 12. Open Questions Resolved

| Question                      | Decision                                                                                                                    |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| iframe vs direct embed        | **iframe** — reuse mcp_excalidraw's full frontend, with CanvasBridge abstraction for future BrowserView swap                |
| MCP stdio vs REST API         | **REST API directly** — pi custom tools call canvas REST API. Schema generated from MCP at build time to prevent drift      |
| Pi full tools (bash/read/etc) | **Optional, off by default** — configurable in settings                                                                     |
| Chat vs terminal              | **Chat** — cleaner UX for diagramming, no terminal                                                                          |
| Reasoning traces              | **Hidden** — only show final text + tool calls                                                                              |
| Default skill                 | **excalidraw-skill bundled** — loaded via explicit ResourceLoader from app resources                                        |
| Multi-tab architecture        | **Single server + doc namespaces** — NOT port-per-tab (oracle review)                                                       |
| Auth storage                  | **App-scoped** (`~/Library/Application Support/Excalix/`) with optional import from `~/.pi/agent/auth.json` (oracle review) |
| Canvas sync direction         | **Bidirectional auto-sync** — canvas→server debounced 500ms. Server is source of truth (oracle review)                      |
| Security                      | **Per-instance auth token** on REST + WS. Bind 127.0.0.1. No open CORS (oracle review)                                      |

---

## 13. Dependencies (package.json outline)

```json
{
  "dependencies": {
    "@mariozechner/pi-coding-agent": "latest",
    "@sinclair/typebox": "^0.32.0",
    "electron-store": "^8.0.0"
  },
  "devDependencies": {
    "electron": "^33.0.0",
    "electron-vite": "^2.0.0",
    "electron-builder": "^25.0.0",
    "@vitejs/plugin-react": "^4.0.0",
    "react": "^18.3.0",
    "react-dom": "^18.3.0",
    "allotment": "^1.20.0",
    "react-markdown": "^9.0.0",
    "remark-gfm": "^4.0.0",
    "rehype-highlight": "^7.0.0",
    "typescript": "^5.8.0",
    "@types/react": "^18.3.0",
    "@types/react-dom": "^18.3.0"
  }
}
```

### Typography Assets

Fonts are bundled with the Electron app (loaded via `@font-face` in CSS):

| Font               | Source                                                    | License | Role                                     |
| ------------------ | --------------------------------------------------------- | ------- | ---------------------------------------- |
| **JetBrains Mono** | [jetbrains.com](https://www.jetbrains.com/lp/mono/)       | OFL     | Machine voice (tools, code, system)      |
| **DM Sans**        | [Google Fonts](https://fonts.google.com/specimen/DM+Sans) | OFL     | Human voice (conversation, markdown, UI) |

Both are free/open-source (SIL Open Font License). Bundled in
`resources/fonts/`.

Upgrade path: If we license `Berkeley Mono` (machine) and `Söhne` (human) later,
they're drop-in replacements with the same metrics.

---

## 14. Risk Assessment

| Risk                                      | Likelihood | Impact | Mitigation                                                                                                                                               |
| ----------------------------------------- | ---------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Bidirectional sync consistency**        | High       | High   | Auto canvas→server sync (500ms debounce), server authoritative, last-write-wins. Tested early in Phase 1.                                                |
| **mcp_excalidraw patching scope**         | High       | Medium | We need significant patches: doc namespaces, auth tokens, auto-sync, embedded mode, selection bridge. Track as fork, contribute upstream where possible. |
| **Export/screenshot on background tabs**  | Medium     | Medium | Active-tab constraint: tools return clear error for background tabs. UX shows "switch to tab" prompt.                                                    |
| Pi SDK version incompatibility            | Medium     | High   | Pin version, test early in Phase 2                                                                                                                       |
| **UI performance with long sessions**     | Medium     | Medium | Virtualize message list (react-virtual), batch IPC events (16-50ms), don't syntax-highlight large JSON by default                                        |
| **Electron process lifecycle**            | Medium     | Medium | Single server process (not per-tab), PID tracking, startup orphan cleanup, health check + backoff                                                        |
| Excalidraw iframe CSP/origin              | Low        | Medium | Explicit CSP allowlist, exact postMessage origins, origin validation in iframe                                                                           |
| **DefaultResourceLoader in packaged app** | Medium     | Medium | Use explicit ResourceLoader (not DefaultResourceLoader) — bundle skill from app resources, don't rely on cwd discovery                                   |
| Canvas server port conflicts              | Low        | Low    | Ephemeral port allocation (port 0 → OS assigns)                                                                                                          |
| Large diagrams slow WebSocket sync        | Low        | Low    | mcp_excalidraw handles this already; debounced auto-sync adds negligible overhead                                                                        |

