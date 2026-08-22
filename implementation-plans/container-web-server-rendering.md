# Container Web Server & Native Rendering Implementation Plan

## Goal
Enable OpenSCAD Studio to run as a standalone Linux container with a web interface, allowing native OpenSCAD execution (faster rendering, system libraries, full CLI capabilities) in the browser without requiring a macOS desktop or local Tauri installation.

## Implemented Architecture
1. **Frontend Transport (`HttpRenderService`)**:
   - Implemented [`HttpRenderService`](../apps/ui/src/services/httpRenderService.ts) (conforming to `IRenderService`) to communicate with `/api/render/init` and `/api/render/native`.
   - Updated `ensureRenderService()` in [`renderService.ts`](../apps/ui/src/services/renderService.ts) to detect if the backend server API is reachable in web mode, using `HttpRenderService` when available and falling back to `WasmRenderService` when running offline or in static web deployment.
2. **Server & Static Asset Serving (`apps/server`)**:
   - Configured Axum in [`main.rs`](../apps/server/src/main.rs) to serve static SPA assets (`dist/`) via `tower_http::services::ServeDir` with fallback to `index.html`.
3. **Container Packaging (`Dockerfile` & `docker-compose.yml`)**:
   - Created multi-stage `Dockerfile`:
     - Stage 1: UI build via Node 20 & pnpm.
     - Stage 2: Rust server build via Cargo.
     - Stage 3: Runtime image (`debian:bookworm-slim` + OpenSCAD 2026.03.16 snapshot AppImage extracted with Manifold `--backend=manifold` support).
   - Created `docker-compose.yml` for local container execution with volume mounting for `/workspace`.
4. **Testing & Validation**:
   - Frontend unit tests in [`httpRenderService.test.ts`](../apps/ui/src/services/__tests__/httpRenderService.test.ts).
   - Server unit tests in [`render.rs`](../apps/server/src/cmd/render.rs).
   - Container smoke test verified:
     - `GET /` -> HTTP 200 SPA HTML
     - `POST /api/render/init` -> OpenSCAD version 2026.03.16
     - `POST /api/render/native` -> 3D OFF mesh bytes via Manifold backend.

## Checklist

### Phase 1: Frontend HTTP Render Service (Step 3)
- [x] Create `apps/ui/src/services/httpRenderService.ts` implementing `IRenderService` using `fetch`.
- [x] Add unit tests in `apps/ui/src/services/__tests__/httpRenderService.test.ts`.
- [x] Update `apps/ui/src/services/renderService.ts` (`ensureRenderService` / `getRenderService`) to discover backend API and use `HttpRenderService` when available in web mode.

### Phase 2: Server Static Hosting & Enhancements
- [x] Update `apps/server/src/main.rs` to serve frontend SPA static files via `tower_http::services::ServeDir`.
- [x] Add Rust unit/integration tests for server endpoints in `apps/server`.

### Phase 3: Container Pipeline & Distro Packaging
- [x] Update `Dockerfile` to:
  - Multi-stage build UI with Node/pnpm.
  - Download and unpack OpenSCAD continuous nightly build (supporting `--backend=manifold`).
  - Bundle server binary and static UI.
- [x] Create `docker-compose.yml` for quick execution and volume mounting.

### Phase 4: Validation & Smoke Testing
- [x] Run full frontend test suite (`pnpm test:unit`).
- [x] Verify container build and live smoke tests.
