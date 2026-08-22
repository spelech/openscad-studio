import { tool } from 'ai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createOpenAI } from '@ai-sdk/openai';
import { z } from 'zod';
import { eventBus, historyService } from '../platform';
import { getRenderService, type RenderOptions } from './renderService';
import type { PreviewSceneStyle } from './previewSceneConfig';
import type { AiProvider } from '../stores/apiKeyStore';
import type { MeasurementUnit } from '../stores/settingsStore';
import {
  buildProjectContextSummary,
  capturePreviewScreenshot,
  listFolderEntries,
} from './studioTooling';

export interface AiToolCallbacks {
  captureCurrentView: () => Promise<string | null>;
  get3dPreviewUrl: () => string | null;
  getPreviewSceneStyle: () => PreviewSceneStyle;
  getUseModelColors: () => boolean;
  /** Returns all project file paths sorted alphabetically */
  listProjectFiles: () => string[];
  /** Read a file's content by relative path (returns null if not found) */
  readProjectFile: (path: string) => string | null;
  /** Returns the current render target path */
  getRenderTargetPath: () => string | null;
  /** Build the current render validation inputs using the same project snapshot path as preview renders. */
  getRenderValidationInputs: () => Promise<{
    code: string;
    renderTargetPath: string | null;
    renderOptions: RenderOptions;
  }>;
  /** Create a new file in the project */
  createProjectFile: (path: string, content: string) => boolean;
  /** Edit a file by exact string replacement. Returns null on success, error string on failure. */
  editProjectFile: (path: string, oldString: string, newString: string) => string | null;
  /** Request a render via the renderRequestStore */
  requestRender: (trigger: string, opts?: { immediate?: boolean; code?: string }) => void;
  /** Change the render target */
  setRenderTarget: (path: string) => boolean;
  getMeasurementUnit: () => MeasurementUnit;
  setMeasurementUnit: (unit: MeasurementUnit) => void;
}

import { buildMakerPrompt } from '../prompts';

export { buildSystemPrompt } from '../prompts';
export const SYSTEM_PROMPT = buildMakerPrompt();

export interface CreateModelOptions {
  baseUrl?: string;
}

export function createModel(
  provider: AiProvider,
  apiKey: string,
  modelId: string,
  options: CreateModelOptions = {}
) {
  if (provider === 'anthropic') {
    const anthropic = createAnthropic({
      apiKey,
      headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
    });
    return anthropic(modelId);
  }
  if (provider === 'openai-compatible') {
    const openai = createOpenAI({
      apiKey: apiKey || 'local',
      baseURL: options.baseUrl,
      name: 'openai-compatible',
    });
    return openai.chat(modelId);
  }
  const openai = createOpenAI({ apiKey });
  return openai(modelId);
}

export function buildTools(callbacks: AiToolCallbacks) {
  const applyEditResultSchema = z.object({
    status: z.enum(['success']),
    message: z.string(),
    __checkpointId: z.string().optional(),
  });

  return {
    get_project_context: tool({
      description:
        'Get an overview of the project: the render target path, its source code, and a top-level file/folder listing. Call this first to understand what you are working with.',
      inputSchema: z.object({}),
      execute: async () => {
        const renderTarget = callbacks.getRenderTargetPath();
        const allFiles = callbacks.listProjectFiles();
        return buildProjectContextSummary({
          renderTarget,
          renderTargetContent: renderTarget ? callbacks.readProjectFile(renderTarget) : null,
          allFiles,
          includeTopLevelListing: true,
        }).replace('[Truncated.]', '[Truncated. Use read_file to see the full content.]');
      },
    }),

    list_folder_contents: tool({
      description:
        'List files and subfolders at a specific directory level in the project. Omit path or pass empty string for the project root.',
      inputSchema: z.object({
        path: z
          .string()
          .optional()
          .default('')
          .describe('Folder path to list (e.g. "lib" or "parts/v2"). Omit for project root.'),
      }),
      execute: async ({ path }) => {
        const allFiles = callbacks.listProjectFiles();
        if (allFiles.length === 0) {
          return 'No project files found.';
        }
        const renderTarget = callbacks.getRenderTargetPath();
        const folder = path?.replace(/\/$/, '') ?? '';
        const listing = listFolderEntries(allFiles, folder, renderTarget);
        if (!listing) {
          return `No files found in ${folder || 'project root'}.`;
        }
        const header = folder ? `Contents of ${folder}/` : 'Project root:';
        return `${header}\n${listing}`;
      },
    }),

    read_file: tool({
      description:
        'Read the contents of a file in the project. Use the relative path as shown by list_project_files.',
      inputSchema: z.object({
        path: z
          .string()
          .describe('Relative path to the file (e.g. "parts.scad" or "lib/utils.scad")'),
      }),
      execute: async ({ path }) => {
        const content = callbacks.readProjectFile(path);
        if (content === null) {
          const available = callbacks.listProjectFiles();
          if (available.length === 0) {
            return `❌ File not found: ${path}\n\nNo project files are available.`;
          }
          return `❌ File not found: ${path}\n\nAvailable files:\n${available.map((p) => `  ${p}`).join('\n')}`;
        }
        return content;
      },
    }),

    get_preview_screenshot: tool({
      description:
        'Capture a screenshot of the 3D/2D preview as a PNG image. Use the view parameter to see the model from different angles.',
      inputSchema: z.object({
        view: z
          .enum([
            'current',
            'front',
            'back',
            'top',
            'bottom',
            'left',
            'right',
            'isometric',
            'quad_view',
          ])
          .optional()
          .default('current')
          .describe(
            'Camera angle. "current" captures what the user sees. Named views render from that direction. "quad_view" renders a composite 2x2 grid (Top, Front, Right, Isometric) for complete 3D spatial grounding.'
          ),
        azimuth: z
          .number()
          .optional()
          .describe('Custom azimuth in degrees (0=front, 90=right). Overrides view if set.'),
        elevation: z
          .number()
          .optional()
          .describe('Custom elevation in degrees (0=level, 90=top-down). Overrides view if set.'),
      }),
      execute: async ({ view, azimuth, elevation }) => {
        return capturePreviewScreenshot({
          captureCurrentView: callbacks.captureCurrentView,
          get3dPreviewUrl: callbacks.get3dPreviewUrl,
          getPreviewSceneStyle: callbacks.getPreviewSceneStyle,
          getUseModelColors: callbacks.getUseModelColors,
          view,
          azimuth,
          elevation,
        });
      },
      toModelOutput({ output }) {
        if (typeof output === 'object' && output !== null && 'image_data_url' in output) {
          const dataUrl = (output as { image_data_url: string }).image_data_url;
          const base64 = dataUrl.replace(/^data:image\/png;base64,/, '');
          return {
            type: 'content' as const,
            value: [
              { type: 'image-data' as const, data: base64, mediaType: 'image/png' },
              { type: 'text' as const, text: 'Screenshot captured successfully.' },
            ],
          };
        }
        if (typeof output === 'object' && output !== null && 'error' in output) {
          return { type: 'text' as const, value: (output as { error: string }).error };
        }
        return { type: 'text' as const, value: String(output) };
      },
    }),

    apply_edit: tool({
      description:
        'Apply an exact string replacement to an OpenSCAD file. The old_string must appear exactly once in the target file. Omit file_path to edit the render target.',
      inputSchema: z.object({
        file_path: z
          .string()
          .optional()
          .describe(
            'Relative path of the file to edit (e.g. "lib/utils.scad"). Omit to edit the render target.'
          ),
        old_string: z.string().describe('The exact text to find (must be unique in the file)'),
        new_string: z.string().describe('The replacement text'),
      }),
      execute: async ({ file_path, old_string, new_string }) => {
        const renderTarget = callbacks.getRenderTargetPath();

        // If targeting a specific non-render-target file, use editProjectFile
        if (file_path && file_path !== renderTarget) {
          const error = callbacks.editProjectFile(file_path, old_string, new_string);
          if (error) {
            return `❌ Failed to apply edit to ${file_path}: ${error}`;
          }
          callbacks.requestRender('ai_edit', { immediate: true });
          return {
            status: 'success' as const,
            message: `Edit applied to ${file_path}.`,
          };
        }

        // Edit the render target (with checkpoints)
        const targetPath = file_path ?? renderTarget;
        if (!targetPath) {
          return '❌ No render target set.';
        }
        const currentCode = callbacks.readProjectFile(targetPath) ?? '';

        // Create checkpoint before edit
        const checkpointId = historyService.createCheckpoint(
          currentCode,
          [],
          'Before AI edit',
          'ai'
        );

        // Apply the edit via projectStore
        const error = callbacks.editProjectFile(targetPath, old_string, new_string);
        if (error) {
          return `❌ Failed to apply edit: ${error}\n\nThe edit was not applied. Please check the exact text and try again.`;
        }

        // Read back the new code for Editor sync
        const newCode = callbacks.readProjectFile(targetPath) ?? '';
        eventBus.emit('code-updated', { code: newCode, source: 'ai' });
        callbacks.requestRender('ai_edit', { immediate: true });

        return {
          status: 'success' as const,
          message: 'Edit applied successfully.',
          __checkpointId: checkpointId,
        };
      },
      toModelOutput({ output }) {
        const parsed = applyEditResultSchema.safeParse(output);
        if (parsed.success) {
          return { type: 'text' as const, value: parsed.data.message };
        }
        return { type: 'text' as const, value: String(output) };
      },
    }),

    get_diagnostics: tool({
      description: 'Get current OpenSCAD compilation errors and warnings',
      inputSchema: z.object({}),
      execute: async () => {
        const { code, renderTargetPath, renderOptions } =
          await callbacks.getRenderValidationInputs();

        if (!renderTargetPath) {
          return '❌ No render target set.';
        }

        const result = await getRenderService().checkSyntax(code, renderOptions);

        if (result.diagnostics.length === 0) {
          return '✅ No errors or warnings. The code compiles successfully.';
        }

        const formatted = result.diagnostics
          .map((d) => {
            const severity =
              d.severity === 'error' ? 'Error' : d.severity === 'warning' ? 'Warning' : 'Info';
            const location = d.line ? ` (line ${d.line}${d.col ? `, col ${d.col}` : ''})` : '';
            return `[${severity}]${location}: ${d.message}`;
          })
          .join('\n');

        return `Current diagnostics:\n\n${formatted}`;
      },
    }),

    trigger_render: tool({
      description: 'Manually trigger a preview render',
      inputSchema: z.object({}),
      execute: async () => {
        eventBus.emit('render-requested', { source: 'ai' });
        return '✅ Render triggered. Check the preview pane for the updated output.';
      },
    }),

    create_file: tool({
      description:
        'Create a new file in the project. Use this to split code into modules or create new entry points.',
      inputSchema: z.object({
        file_path: z
          .string()
          .describe('Relative path for the new file (e.g. "lib/utils.scad" or "box_lid.scad")'),
        content: z.string().describe('Initial file content'),
        rationale: z
          .string()
          .describe('Human-readable explanation of why this file is being created'),
      }),
      execute: async ({ file_path, content, rationale }) => {
        const success = callbacks.createProjectFile(file_path, content);
        if (!success) {
          return `❌ Failed to create ${file_path}: the file already exists or the path is invalid.\n\nRationale: ${rationale}\n\nUse \`apply_edit\` with \`file_path\` to modify an existing file.`;
        }
        return `✅ Created ${file_path}\n\nRationale: ${rationale}\n\nThe file is now available for \`include\`/\`use\` from other files.`;
      },
    }),

    set_render_target: tool({
      description:
        'Change which file is compiled and previewed. The render target is the entry point file that OpenSCAD compiles.',
      inputSchema: z.object({
        file_path: z.string().describe('Relative path of the file to set as the render target'),
      }),
      execute: async ({ file_path }) => {
        const success = callbacks.setRenderTarget(file_path);
        if (!success) {
          const files = callbacks.listProjectFiles();
          if (files.length === 0) {
            return `❌ File not found: ${file_path}\n\nNo project files available.`;
          }
          return `❌ File not found: ${file_path}\n\nAvailable files:\n${files.map((p) => `  ${p}`).join('\n')}`;
        }
        return `✅ Render target changed to ${file_path}. The preview now compiles and renders this file.`;
      },
    }),

    set_measurement_unit: tool({
      description: 'Change the display unit for measurements shown in the viewer panels',
      inputSchema: z.object({
        unit: z.enum(['mm', 'cm', 'in', 'units']).describe('The unit to display measurements in'),
      }),
      execute: async ({ unit }) => {
        callbacks.setMeasurementUnit(unit);
        const labels: Record<string, string> = {
          mm: 'millimeters (mm)',
          cm: 'centimeters (cm)',
          in: 'inches (in)',
          units: 'dimensionless units',
        };
        return `✅ Measurement unit changed to ${labels[unit]}.`;
      },
    }),
  };
}
