# AGENTS.md - AI Agent Architecture

This document describes the AI system that is currently implemented in OpenSCAD Studio.

## Overview

OpenSCAD Studio runs the AI copilot client-side with multi-platform deployment options:

- The same React/TypeScript AI stack is used in the standalone web app, the Tauri desktop app, and the containerized web server.
- Model requests are made directly from the frontend with the Vercel AI SDK.
- Hosted providers use Anthropic/OpenAI endpoints; local and self-hosted models use a configurable OpenAI-compatible endpoint such as LiteLLM, Ollama, llama.cpp, or LM Studio.
- Tauri provides desktop shell features such as native file dialogs, filesystem access, native rendering, and a desktop-only localhost MCP bridge for external agents.
- Containerized Linux server (`apps/server`) provides native OpenSCAD binary execution with Manifold engine support, forward-auth user-isolated workspaces (PocketID / TinyAuth), and bundled BOSL2 libraries.
- OpenSCAD rendering uses:
  - `openscad-wasm` in a Web Worker (static web)
  - Bundled native OpenSCAD binary via Tauri IPC (macOS desktop)
  - Bundled native OpenSCAD Manifold binary via Axum HTTP API (Linux container server)

The top-level `README.md` is user-facing. Keep it focused on product-level information and avoid turning it into an engineering index; architecture, roadmap, analytics, and implementation details should live in assistant/developer docs instead.

## Design Context

### Users

OpenSCAD Studio should optimize first for hobbyist makers. These users are building precise 2D and 3D models for fabrication, prototyping, printing, laser cutting, and personal projects. They value tools that help them move quickly without feeling simplified or toy-like, and they want an environment that supports experimentation while still feeling trustworthy for exact work.

### Brand Personality

The brand personality is build, speed, precision. The product should feel professional, technically credible, and efficient. It should support focused making work with confidence and clarity rather than leaning on playful novelty or overt AI-first theatrics.

### Aesthetic Direction

Preserve and tighten the current aesthetic instead of replacing it. The existing theme system is a strength and should remain intact, with Solarized Dark continuing as the default baseline unless intentionally changed elsewhere. The visual direction should take cues from tools like Ableton Live and Affinity Designer: dense but deliberate, polished, capable, and tuned for serious creative work. Avoid anything that feels generic, glossy, or obviously AI-generated.

### Design Principles

1. Respect maker workflows. Prioritize fast iteration, precise feedback, and layouts that help users stay in flow while modeling.
2. Tighten, do not reinvent. Improve hierarchy, spacing, contrast, and polish within the current design language instead of introducing a disconnected visual reset.
3. Feel professionally technical. Interfaces should communicate capability and precision without becoming cold, cluttered, or intimidating.
4. Preserve theme flexibility. New UI work must fit naturally into the existing theme system and work well in both dark and light themes.
5. Avoid AI-generic styling. Favor intentional, grounded, tool-like design over flashy gradients, empty decoration, or trendy "generated" aesthetics.

## Current Architecture

```
┌─────────────────────────────────────────────────────────────┐
│ React Frontend (shared by Web, Desktop & Linux Server)      │
│ ├── WelcomeScreen.tsx      (welcome composer + profiles)   │
│ ├── AiPromptPanel.tsx      (chat transcript + composer)    │
│ ├── PromptProfileSelector  (Maker, BOSL2, Vanilla, Compact)│
│ ├── AiComposer.tsx         (shared text/image input)       │
│ ├── useAiAgent.ts          (AI state, streaming, drafts)   │
│ ├── aiService.ts           (model + tool definitions)      │
│ ├── prompts/               (modular prompt profile catalog)│
│ └── renderService.ts       (wasm, tauri IPC, or HTTP server)│
└─────────────────────────────────────────────────────────────┘
                 │
                 │ HTTPS / localhost from the client
                 ▼
        ┌───────────────────┐
        │ Anthropic API     │
        └───────────────────┘
                 │
                 ▼
        ┌───────────────────┐
        │ OpenAI API        │
        └───────────────────┘
                 │
                 ▼
        ┌───────────────────┐
        │ LiteLLM / Ollama  │
        │ OpenAI-compatible │
        └───────────────────┘

Server and Desktop Execution Environments:
┌───────────────────────────────┐     ┌───────────────────────────────┐
│ Tauri / Rust (macOS Desktop)  │     │ Axum Server (Linux Container) │
│ ├── native menus & dialogs    │     │ ├── static SPA serving        │
│ ├── native OpenSCAD binary    │     │ ├── native OpenSCAD rendering │
│ ├── localhost MCP server      │     │ ├── PocketID user isolation   │
│ └── local project directories │     │ └── bundled BOSL2 library     │
└───────────────────────────────┘     └───────────────────────────────┘
```

## AI Prompt Profiles Architecture

System prompts are organized modularly under `apps/ui/src/prompts/`:

1. **3D Printing & Maker Expert (`maker`)**: The default profile tuned for rapid physical fabrication. Enforces the Epsilon overlap rule (`eps = 0.01; translate([0,0,-eps]) cylinder(...)`) to guarantee clean non-manifold booleans, mechanical fit tolerances (0.15mm press fit, 0.30mm sliding fit, hole shrinkage compensation, 45° chamfers), `$fs/$fa` performance constraints, Customizer `@studio` metadata annotations, and mandatory `get_diagnostics` verification loops.
2. **BOSL2 Advanced Parametric CAD (`bosl2`)**: Includes `<BOSL2/std.scad>` syntax, attachments (`attach(TOP, BOTTOM)`), `cuboid`, `cyl`, `prismoid`, `diff("tag")`, `metric_bolt`, and `teardrop`.
3. **Vanilla OpenSCAD (`vanilla`)**: Full standard language reference and advanced CSG operations (`hull`, `minkowski`, `offset`, extrusions).
4. **Compact (`compact`)**: Token-efficient prompt (~30 lines) optimized for small context windows and fast local LLMs (Ollama / llama.cpp / LiteLLM).
5. **Custom (`custom`)**: User-defined instructions and system prompt overrides.

Users can switch active prompt profiles dynamically in `AiSettings.tsx` or via the composer `PromptProfileSelector` toolbar badge.

## Security Model

### API keys and local provider settings

Hosted AI API keys are currently stored client-side in obfuscated localStorage-backed state, including when the app runs inside the Tauri webview or container web client. OpenAI-compatible provider settings (LiteLLM, Ollama, LM Studio), including base URL, model id, and optional API key, are also stored locally.

- This is a convenience tradeoff for a shared web + desktop + container AI implementation.
- It is not equivalent to backend-only secret storage.
- The current architecture intentionally prioritizes one shared AI stack across web and desktop over secret isolation.
- Local provider API keys are optional; Ollama and LM Studio work without one, while LiteLLM uses Bearer keys when configured.

Relevant code:

- `apps/ui/src/stores/apiKeyStore.ts`
- `apps/ui/src/hooks/useAiAgent.ts`
- `apps/ui/src/services/aiService.ts`

### Multi-User Workspace Sandboxing

When deployed via Docker / Linux server (`apps/server`), the backend supports Forward-Auth authentication proxies (PocketID, TinyAuth, Remote-User, Authelia, Authentik):

- Authenticated user identities are extracted from forward-auth headers (`X-PocketID-User`, `Remote-User`, `X-Forwarded-User`).
- User IDs are strictly sanitized against path traversal and sandboxed under `/workspace/users/{user_id}/`.
- Unauthenticated requests default to `/workspace/default/`.

Relevant code:

- `apps/server/src/auth.rs`
- `apps/server/src/cmd/render.rs`

### Editing model

The AI editing flow is diff-based and validated client-side:

1. The model reads the current OpenSCAD code through tools.
2. The model proposes exact-string edits through `apply_edit`.
3. The edit is validated in TypeScript.
4. OpenSCAD syntax is checked before the change is accepted.
5. The editor and preview update locally.

Relevant code:

- `apps/ui/src/services/aiService.ts`
- `apps/ui/src/hooks/useAiAgent.ts`
- `apps/ui/src/services/renderService.ts`

## Communication Flow

### Chat flow

1. The user types a prompt or attaches images in the shared composer.
2. `useAiAgent.ts` converts chat messages into Vercel AI SDK message parts.
3. `streamText()` sends the request directly to the selected provider (Anthropic, OpenAI, or OpenAI-compatible LiteLLM/Ollama).
4. Streaming text and tool calls update the transcript in real time.
5. Tool execution happens locally in the frontend.

Desktop builds also expose a localhost MCP server from Tauri for external-agent workflows, with requests bridged into the active workspace window.

### Provider selection

- The current provider and model id are stored together in local storage.
- Quick presets exist for hosted providers (Anthropic, OpenAI) and local/gateway servers (**LiteLLM**, **Ollama**, **LM Studio**, **llama.cpp**).
- Available hosted models are fetched from provider APIs on the client when keys exist.
- The OpenAI-compatible provider queries `/models` when supported by the local gateway.

Relevant code:

- `apps/ui/src/hooks/useModels.ts`
- `apps/ui/src/components/ModelSelector.tsx`
- `apps/ui/src/components/settings/AiSettings.tsx`
- `apps/ui/src/stores/apiKeyStore.ts`

## Tool Definitions

The client-side AI agent exposes these tools through `aiService.ts`:

- `get_project_context`
- `list_folder_contents`
- `read_file`
- `get_preview_screenshot`: Captures current view, preset camera angles, or `quad_view` (2x2 grid composite of Top, Front, Right, and Isometric views for full 3D spatial grounding)
- `apply_edit`
- `create_file`
- `set_render_target`
- `get_diagnostics`
- `trigger_render`
- `set_measurement_unit`

All tool execution is implemented in TypeScript and runs inside the app frontend.

## Deployment Targets: Web vs Desktop vs Linux Container

### Shared
- React UI
- AI chat/composer state and dynamic prompt profiles
- Vercel AI SDK provider calls
- Diagnostics parsing
- Image attachment preprocessing and multi-view rendering

### Linux Container (`apps/server` / Docker)
- Bundled native OpenSCAD binary with Manifold CSG engine
- Bundled BOSL2 parametric CAD library
- User-isolated filesystem workspaces with PocketID / TinyAuth forward-auth support
- Standalone SPA hosting and REST render endpoints (`/api/render/native`, `/api/health`, `/api/info`, `/api/auth/me`)

### Tauri-only
- Native file dialogs
- Full local filesystem reads/writes
- Native menus
- Desktop packaging/runtime
- Native OpenSCAD binary rendering via IPC
- Localhost MCP endpoint for external agents
- Multi-file project directory management

### Static Web (`openscad-wasm`)
- In-browser rendering via WebAssembly Web Worker
- In-memory ephemeral file system
- Share link publishing via Cloudflare Pages + KV/R2

## Parallel agents

Multiple AI agents may be working on this repository simultaneously. If you encounter unexpected changes, new files, or errors that you did not introduce, ignore them and move on. Do not attempt to delete, revert, or fix changes made by other agents unless the user explicitly asks you to work in that area.

## Pull requests

Unless the user explicitly says otherwise, open pull requests against `main`. Do not target release branches or any other base branch by default.

For end-to-end implementation requests such as `/create <prompt>` or "take this from plan to PR", use the repo-local `create-feature` skill under `.agents/skills/create-feature/`. That workflow should own the implementation plan, choose tests based on the changed behavior, run deterministic local validation through `scripts/validate-changes.sh`, open a draft PR against `main`, and return the PR preview URL when one applies.

## Implementation plans

When starting a non-trivial feature or change, create a Markdown plan file in `implementation-plans/` (for example, `implementation-plans/ai-edit-validation.md`). The plan should outline the goal, approach, affected files, and a checklist of steps.

As you work, mark off progress in the plan file using `- [x]` checkboxes. The plan file serves as a durable, human-readable record of what was done and what remains, and it persists across sessions in a way ephemeral agent state does not.

The `create-feature` skill follows the same rule: for non-trivial work it must create and maintain an implementation plan before or alongside code changes, then keep the checklist updated as steps complete.

Do not create an implementation plan for small maintenance-only tasks. Straightforward fixes such as formatting cleanup, lint cleanup, CI-only breakage fixes, typo/docs-only edits, or other narrow housekeeping changes should be done without adding a new file under `implementation-plans/`.

## Current Status

This document is intentionally scoped to the architecture that exists today:

- AI is client-side
- keys are client-side
- Tauri is not an AI backend
- web and desktop share one AI implementation

If the project later moves AI transport or key handling into Rust/Tauri, this document should be updated again at that time.
