/**
 * HTTP OpenSCAD render service for web container / backend server deployments.
 *
 * Routes render requests over HTTP to the Axum backend server
 * (/api/render/native) instead of the WASM Web Worker or Tauri IPC.
 */

import {
  type IRenderService,
  type RenderOptions,
  type RenderResult,
  type ExportFormat,
  type ExportOptions,
  type SyntaxCheckResult,
  type Diagnostic,
  RenderCache,
  generateRenderCacheKey,
  hasOnlyTopLevelDimensionMismatchErrors,
  parseOpenScadStderr,
} from './renderService';
import { createExportValidationError } from './exportErrors';

// ============================================================================
// Types (matching Axum server structs)
// ============================================================================

interface RenderNativeResponse {
  output: number[]; // Vec<u8> serialized as JSON array of numbers
  stderr: string;
  exit_code: number;
  duration_ms: number;
}

interface RenderInitResponse {
  version: string;
}

// ============================================================================
// HttpRenderService
// ============================================================================

export class HttpRenderService implements IRenderService {
  private baseUrl: string;
  private cache = new RenderCache();
  private initPromise: Promise<void> | null = null;
  private disposed = false;
  private version: string | null = null;
  private activeAbortControllers = new Set<AbortController>();

  constructor(baseUrl = '') {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  /**
   * Initialize: check the server OpenSCAD binary version.
   */
  async init(): Promise<void> {
    if (this.disposed) {
      throw new Error('HttpRenderService has been disposed');
    }

    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const res = await fetch(`${this.baseUrl}/api/render/init`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        });
        if (!res.ok) {
          throw new Error(`Server returned HTTP ${res.status}: ${await res.text()}`);
        }
        const data = (await res.json()) as RenderInitResponse;
        this.version = data.version;
        console.info(`[HttpRenderService] OpenSCAD initialized: ${data.version}`);
      } catch (e) {
        this.initPromise = null;
        throw new Error(`Failed to initialize HTTP OpenSCAD server: ${e}`);
      }
    })();

    return this.initPromise;
  }

  /**
   * Get the cached OpenSCAD version string (available after init).
   */
  getVersion(): string | null {
    return this.version;
  }

  /**
   * Check if a render result is already cached.
   */
  async getCached(code: string, options: RenderOptions = {}): Promise<RenderResult | null> {
    const cacheKey = await generateRenderCacheKey(code, options);
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return {
        output: cached.output,
        kind: cached.kind,
        diagnostics: cached.diagnostics,
      };
    }
    return null;
  }

  /**
   * Render OpenSCAD code using the backend server.
   */
  async render(code: string, options: RenderOptions = {}): Promise<RenderResult> {
    const {
      view = '3d',
      backend = 'manifold',
      auxiliaryFiles,
      inputPath,
      workingDir,
      libraryPaths,
    } = options;

    // Check cache
    const cacheKey = await generateRenderCacheKey(code, options);
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return {
        output: cached.output,
        kind: cached.kind,
        diagnostics: cached.diagnostics,
      };
    }

    await this.init();

    // Build CLI args
    const is3d = view === '3d';
    const outputPath = is3d ? '/output.off' : '/output.svg';
    const kind: 'mesh' | 'svg' = is3d ? 'mesh' : 'svg';

    const args = ['/input.scad', '-o', outputPath];
    if (backend === 'manifold') args.push('--backend=manifold');
    else if (backend === 'cgal') args.push('--backend=cgal');

    const result = await this.invokeRender(
      code,
      args,
      auxiliaryFiles,
      inputPath,
      workingDir,
      libraryPaths
    );
    const diagnostics = parseOpenScadStderr(result.stderr);
    const output = new Uint8Array(result.output);

    // Cache the result
    this.cache.set(cacheKey, {
      output,
      kind,
      diagnostics,
      timestamp: Date.now(),
    });

    return { output, kind, diagnostics };
  }

  /**
   * Export a model in a specific format.
   */
  async exportModel(
    code: string,
    format: ExportFormat,
    options: ExportOptions = {}
  ): Promise<Uint8Array> {
    const { backend = 'manifold' } = options;

    await this.init();

    const outputPath = `/output.${format}`;
    const args = ['/input.scad', '-o', outputPath];

    if (backend === 'manifold') args.push('--backend=manifold');
    else if (backend === 'cgal') args.push('--backend=cgal');

    if (format === 'stl') {
      args.push('--export-format=binstl');
    }

    const allFiles =
      options.libraryFiles || options.auxiliaryFiles
        ? { ...(options.libraryFiles || {}), ...(options.auxiliaryFiles || {}) }
        : undefined;

    const result = await this.invokeRender(
      code,
      args,
      allFiles,
      options.inputPath,
      options.workingDir,
      options.libraryPaths
    );
    const output = new Uint8Array(result.output);

    if (output.length === 0) {
      const diagnostics = parseOpenScadStderr(result.stderr);
      const errors = diagnostics.filter((d: Diagnostic) => d.severity === 'error');
      if (errors.length > 0) {
        throw createExportValidationError(errors.map((e: Diagnostic) => e.message));
      }
      throw new Error('Export produced no output');
    }

    return output;
  }

  /**
   * Check syntax by rendering.
   */
  async checkSyntax(code: string, options: RenderOptions = {}): Promise<SyntaxCheckResult> {
    await this.init();

    const preferredView = options.view ?? '3d';
    const allFiles =
      options.libraryFiles || options.auxiliaryFiles
        ? { ...(options.libraryFiles || {}), ...(options.auxiliaryFiles || {}) }
        : undefined;

    const runSyntaxCheck = async (view: '2d' | '3d') => {
      const outputPath = view === '3d' ? '/output.stl' : '/output.svg';
      const args = ['/input.scad', '-o', outputPath, '--backend=manifold'];
      const result = await this.invokeRender(
        code,
        args,
        allFiles,
        options.inputPath,
        options.workingDir,
        options.libraryPaths
      );
      return parseOpenScadStderr(result.stderr);
    };

    const diagnostics = await runSyntaxCheck(preferredView);
    if (!hasOnlyTopLevelDimensionMismatchErrors(diagnostics)) {
      return { diagnostics };
    }

    const fallbackView = preferredView === '3d' ? '2d' : '3d';
    return { diagnostics: await runSyntaxCheck(fallbackView) };
  }

  /**
   * Cancel running render requests.
   */
  cancel(): void {
    for (const controller of this.activeAbortControllers) {
      controller.abort();
    }
    this.activeAbortControllers.clear();
  }

  clearCache(): void {
    this.cache.clear();
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
  }

  // --------------------------------------------------------------------------
  // Private
  // --------------------------------------------------------------------------

  private async invokeRender(
    code: string,
    args: string[],
    auxiliaryFiles?: Record<string, string>,
    inputPath?: string,
    workingDir?: string,
    libraryPaths?: string[]
  ): Promise<RenderNativeResponse> {
    if (this.disposed) {
      throw new Error('HttpRenderService has been disposed');
    }

    const controller = new AbortController();
    this.activeAbortControllers.add(controller);

    try {
      const res = await fetch(`${this.baseUrl}/api/render/native`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code,
          args,
          auxiliary_files:
            auxiliaryFiles && Object.keys(auxiliaryFiles).length > 0 ? auxiliaryFiles : null,
          input_path: inputPath ?? null,
          working_dir: workingDir ?? null,
          library_paths: libraryPaths && libraryPaths.length > 0 ? libraryPaths : null,
        }),
        signal: controller.signal,
      });

      if (!res.ok) {
        const errorText = await res.text();
        throw new Error(`HTTP render error (${res.status}): ${errorText}`);
      }

      return (await res.json()) as RenderNativeResponse;
    } finally {
      this.activeAbortControllers.delete(controller);
    }
  }
}
