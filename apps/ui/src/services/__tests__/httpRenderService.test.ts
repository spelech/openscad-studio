/** @jest-environment jsdom */

import { jest } from '@jest/globals';
import { webcrypto } from 'node:crypto';
import { TextDecoder, TextEncoder } from 'node:util';

beforeAll(() => {
  Object.defineProperty(globalThis, 'TextEncoder', {
    configurable: true,
    writable: true,
    value: TextEncoder,
  });
  Object.defineProperty(globalThis, 'TextDecoder', {
    configurable: true,
    writable: true,
    value: TextDecoder,
  });
  Object.defineProperty(globalThis, 'crypto', {
    configurable: true,
    writable: true,
    value: webcrypto,
  });
});

function createJsonResponse(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  } as Response;
}

describe('HttpRenderService', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.resetModules();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('initializes and executes render over HTTP API', async () => {
    let renderCallCount = 0;

    const mockFetch = jest.fn(async (url: RequestInfo | URL) => {
      const urlStr = url.toString();
      if (urlStr.endsWith('/api/render/init')) {
        return createJsonResponse({ version: 'OpenSCAD 2026.03.16' });
      }
      if (urlStr.endsWith('/api/render/native')) {
        renderCallCount += 1;
        return createJsonResponse({
          output: [renderCallCount],
          stderr: '',
          exit_code: 0,
          duration_ms: 10,
        });
      }
      return createJsonResponse('Not found', 404);
    });

    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const { HttpRenderService } = await import('../httpRenderService');
    const service = new HttpRenderService();

    await service.init();
    expect(service.getVersion()).toBe('OpenSCAD 2026.03.16');

    const result = await service.render('cube(10);', { view: '3d' });
    expect(result).toEqual({
      output: new Uint8Array([1]),
      kind: 'mesh',
      diagnostics: [],
    });

    expect(mockFetch).toHaveBeenCalledWith(
      '/api/render/native',
      expect.objectContaining({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
    );
  });

  it('invalidates cache when auxiliary files change', async () => {
    let renderCallCount = 0;

    const mockFetch = jest.fn(async (url: RequestInfo | URL) => {
      const urlStr = url.toString();
      if (urlStr.endsWith('/api/render/init')) {
        return createJsonResponse({ version: 'OpenSCAD 2026.03.16' });
      }
      if (urlStr.endsWith('/api/render/native')) {
        renderCallCount += 1;
        return createJsonResponse({
          output: [renderCallCount],
          stderr: '',
          exit_code: 0,
          duration_ms: 5,
        });
      }
      return createJsonResponse('Not found', 404);
    });

    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const { HttpRenderService } = await import('../httpRenderService');
    const service = new HttpRenderService();

    await expect(
      service.render('include <dep.scad>\ncube(size);', {
        view: '3d',
        auxiliaryFiles: { 'dep.scad': 'size = 10;' },
      })
    ).resolves.toEqual({
      output: new Uint8Array([1]),
      kind: 'mesh',
      diagnostics: [],
    });

    await expect(
      service.render('include <dep.scad>\ncube(size);', {
        view: '3d',
        auxiliaryFiles: { 'dep.scad': 'size = 20;' },
      })
    ).resolves.toEqual({
      output: new Uint8Array([2]),
      kind: 'mesh',
      diagnostics: [],
    });

    expect(renderCallCount).toBe(2);
  });

  it('retries syntax checks in 2D mode when 3D pass reports top-level mismatch', async () => {
    let renderCalls = 0;
    const mockFetch = jest.fn(async (url: RequestInfo | URL) => {
      const urlStr = url.toString();
      if (urlStr.endsWith('/api/render/init')) {
        return createJsonResponse({ version: 'OpenSCAD 2026.03.16' });
      }
      if (urlStr.endsWith('/api/render/native')) {
        renderCalls += 1;
        return createJsonResponse({
          output: [],
          stderr:
            renderCalls === 1 ? 'Current top level object is not a 3D object.' : 'WARNING: 2D note',
          exit_code: 0,
          duration_ms: 5,
        });
      }
      return createJsonResponse('Not found', 404);
    });

    globalThis.fetch = mockFetch as unknown as typeof fetch;

    const { HttpRenderService } = await import('../httpRenderService');
    const service = new HttpRenderService();

    const syntaxResult = await service.checkSyntax('square(10);');
    expect(syntaxResult).toEqual({
      diagnostics: [
        {
          severity: 'warning',
          line: undefined,
          col: undefined,
          message: 'WARNING: 2D note',
        },
      ],
    });
    expect(renderCalls).toBe(2);
  });
});
