# Container Environment, LiteLLM, PocketID User Isolation & AI Prompt Profiles

## Goal

Enhance OpenSCAD Studio for Linux container environments with forward-auth user isolation (PocketID/TinyAuth), bundled BOSL2 library support, seamless LiteLLM gateway integration with UI presets, selectable AI prompt profiles (Maker 3D printing, BOSL2, Vanilla, Compact), multi-view 3D vision projections, and automated container image builds with semantic versioning via GitHub Actions.

## Approach

1. **Linux Container Hardening & BOSL2 Bundling**:
   - Update `Dockerfile` to include necessary runtime libraries (`libgl1-mesa-glx`, `libegl1`, `libfontconfig1`, `libharfbuzz0b`, `libgomp1`, `fonts-dejavu-core`).
   - Bundle BOSL2 into `/opt/openscad/libraries/BOSL2` and configure OpenSCAD library search path.
   - Add `GET /api/health` and `GET /api/info` endpoints to `apps/server/src/main.rs`.
   - Add PocketID / TinyAuth / forward-auth user extraction (`Remote-User`, `X-Forwarded-User`, `X-Auth-Request-User`, `X-PocketID-User`) to isolate workspaces under `/workspace/users/{user_id}/`.
2. **LiteLLM Gateway Integration**:
   - Add a dedicated LiteLLM preset in `AiSettings.tsx` with default URL `http://localhost:4000/v1` and CORS guidance.
   - Ensure `useModels.ts` queries `/models` and gracefully handles LiteLLM model lists.
3. **AI Prompt Profiles & System Prompt Overhaul**:
   - Create modular prompt profiles (`maker`, `bosl2`, `vanilla`, `compact`, `custom`) under `apps/ui/src/prompts/`.
   - Add Epsilon rule for clean manifold booleans, 3D printing tolerances, `$fs/$fa` performance guidelines, and mandatory diagnostic verification loops.
   - Add prompt profile selection to `settingsStore.ts`, `AiSettings.tsx`, and `AiComposer.tsx`.
4. **Multi-View 3D Vision Projections**:
   - Add `quad_view` (Top, Front, Right, Isometric 2x2 grid composite) in `studioTooling.ts` / `offscreenRenderer.ts` for unambiguous 3D spatial grounding for vision LLMs.
5. **Container CI/CD & Semantic Versioning**:
   - Create `.github/workflows/docker.yml` to build and publish multi-arch container images to GHCR tagged with semantic versioning (`vX.Y.Z`, `latest`, `sha-*`).

## Affected Areas

- `Dockerfile`
- `apps/server/src/main.rs`
- `apps/server/src/cmd/render.rs`
- `apps/server/Cargo.toml`
- `apps/ui/src/services/aiService.ts`
- `apps/ui/src/services/studioTooling.ts`
- `apps/ui/src/services/offscreenRenderer.ts`
- `apps/ui/src/stores/settingsStore.ts`
- `apps/ui/src/stores/apiKeyStore.ts`
- `apps/ui/src/hooks/useAiAgent.ts`
- `apps/ui/src/hooks/useModels.ts`
- `apps/ui/src/components/settings/AiSettings.tsx`
- `apps/ui/src/components/AiComposer.tsx`
- `apps/ui/src/prompts/*`
- `.github/workflows/docker.yml`

## Checklist

- [x] Create implementation plan and review repo setup
- [x] Phase 1: Update `apps/server` with health/info endpoints, forward-auth header extraction, user-isolated workspace sandboxing, and BOSL2 library support
- [x] Phase 2: Update `Dockerfile` with runtime libraries, BOSL2 bundle, and healthcheck
- [x] Phase 3: Add LiteLLM quick-connect preset and CORS guidance in AI Settings
- [x] Phase 4: Implement modular AI Prompt Profiles (`maker`, `bosl2`, `vanilla`, `compact`, `custom`) and dynamic system prompt builder
- [x] Phase 5: Wire Prompt Profile state to `settingsStore.ts`, `AiSettings.tsx`, and `AiComposer.tsx`
- [x] Phase 6: Add Quad-View composite 3D vision rendering in `studioTooling.ts`
- [x] Phase 7: Add GitHub Actions workflow for container build, GHCR publish, and semantic versioning
- [x] Phase 8: Add unit tests for new server endpoints, prompt builder, and settings
- [x] Phase 9: Run validation checks (`scripts/validate-changes.sh`), commit atomically, create PR, and squash-merge to `main`
