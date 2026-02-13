# Excalix TODO

> Action checklist derived from `PLAN.md`. Keep details there; this file tracks execution.

## Phase 0 — mcp_excalidraw Fork & Core Patches

- [ ] Fork/vendor `mcp_excalidraw` into project (`excalix/canvas-server/` or patched dependency).
- [ ] Refactor server to multi-document namespaces (`/api/docs/:docId/*`).
- [ ] Scope WS clients/broadcasts by `docId` room.
- [ ] Add per-instance auth token and enforce on all REST endpoints.
- [ ] Validate auth token on WS handshake.
- [ ] Bind server to `127.0.0.1` only.
- [ ] Replace open CORS with explicit origin allowlist.
- [ ] Add bidirectional auto-sync (canvas → server) with 500ms debounce.
- [ ] Add embedded mode and hide canvas header chrome in iframe mode.
- [ ] Add selection bridge (canvas selection → parent `postMessage`).
- [ ] Add highlight bridge (`excalix:highlight` from parent → canvas flash highlight).
- [ ] Add theme bridge (`excalix:theme` from parent → Excalidraw theme).
- [ ] Read `docId` from URL in frontend; include in WS and API calls.
- [ ] Verify all 26 MCP tools still work with patched server.

## Phase 1 — Electron Foundation

- [ ] Initialize Electron + Vite app with frameless `hiddenInset` window.
- [ ] Create base main/preload/renderer structure.
- [ ] Implement canvas server manager (ephemeral port, token, lifecycle, health checks).
- [ ] Build split layout (chat left, canvas iframe right).
- [ ] Load iframe with `docId`, `token`, and `embedded=true`.
- [ ] Validate Excalidraw render + theme bridge + selection bridge.
- [ ] Implement basic IPC bridge (main ↔ renderer).
- [ ] Apply security hardening (CSP, deny window open, strict origin checks).

## Phase 2 — AI Integration

- [ ] Integrate pi SDK with explicit `ResourceLoader`.
- [ ] Add app-scoped storage under `app.getPath("userData")/excalix-agent/`.
- [ ] Implement auth flow (app auth, optional import from `~/.pi`, manual setup).
- [ ] Add build-time MCP `tools/list` schema artifact generation.
- [ ] Generate all 26 custom pi tool wrappers from schema.
- [ ] Ensure tool wrappers call canvas REST with auth token and `AbortSignal`.
- [ ] Bundle and load `excalidraw-skill` from app resources.
- [ ] Forward pi events via batched IPC (16–50ms).
- [ ] Implement basic chat streaming flow (prompt → response rendering).

## Phase 3 — Chat Panel (Technical Cartography)

- [ ] Bundle/apply typography pair (JetBrains Mono + DM Sans).
- [ ] Implement continuous message stream layout (no cards/bubbles).
- [ ] Implement Activity Rail with status + summary + collapse/expand.
- [ ] Add running rail pulse animation.
- [ ] Add Markdown rendering with GFM + code highlighting.
- [ ] Stream assistant text as immediate append.
- [ ] Render inline screenshot thumbnails for `get_canvas_screenshot`.
- [ ] Show selection-context pill above input.
- [ ] Add streaming stop controls (Esc + button).
- [ ] Implement empty-state prompt with starter categories.
- [ ] Virtualize message list for long sessions.

## Phase 4 — Theming & Layout

- [ ] Implement dark/light CSS token system.
- [ ] Add theme toggle + system theme detection.
- [ ] Sync theme to canvas iframe via `postMessage`.
- [ ] Add 200ms theme cross-fade transitions.
- [ ] Add collapsible chat/canvas panels (40px collapsed strip behavior).
- [ ] Finalize resizable split pane constraints and divider interactions.
- [ ] Persist layout state to local storage.
- [ ] Add Activity Rail verbosity modes (compact/quiet/debug).

## Phase 5 — Session & File Management

- [ ] Persist session triplet: `.jsonl`, `.excalidraw.json`, `checkpoint.json`.
- [ ] Use atomic writes (`.tmp` then rename).
- [ ] Save full Excalidraw payload (`elements`, `appState`, `files`).
- [ ] Implement resume flow with checkpoint/schema validation.
- [ ] Add auto-save timer + save on tab/session switch/close.
- [ ] Implement Save/Save As/Open for `.excalidraw` files.
- [ ] Implement PNG/SVG export via canvas export pipeline.
- [ ] Maintain recent files list.

## Phase 6 — Tabs & Settings

- [ ] Build tab bar UI (active indicator, hover close, rename on double-click).
- [ ] Model each tab as `docId` namespace + dedicated pi session.
- [ ] New tab flow: create doc namespace + fresh session.
- [ ] Build settings dialog (model, theme, rail mode, prompt append, skills).
- [ ] Add model picker from shared AuthStorage + ModelRegistry.
- [ ] Add long-session ergonomics: chat search, jump-to-error, copy actions.

## Phase 7 — Distribution & Polish

- [ ] Implement macOS menu bar per plan.
- [ ] Implement keyboard shortcuts (Cmd+T/W/B, Cmd+Shift+F, etc.).
- [ ] Configure electron-builder for macOS `.app`/`.dmg`.
- [ ] Ensure local dev workflow (`npm start`).
- [ ] Add robust error handling (server crashes, agent/tool/network failures).
- [ ] Run performance audit (IPC batching, virtualization, large diagrams).
- [ ] Build first-run onboarding (welcome + auth setup/import flow).

## Cross-Cutting Validation

- [ ] Enforce active-tab behavior for screenshot/export tools with clear UX messaging.
- [ ] Confirm server-side state is always current via bidirectional sync.
- [ ] Verify app never writes to `~/.pi/agent/*`.
- [ ] Verify strict `postMessage` origin usage (no wildcard).
- [ ] Confirm generated tool schemas stay in sync with MCP source definitions.
