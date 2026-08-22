import type { AiPromptProfile } from './types';
import { buildMakerPrompt } from './makerPrompt';
import { buildBosl2Prompt } from './bosl2Prompt';
import { buildVanillaPrompt } from './vanillaPrompt';
import { buildCompactPrompt } from './compactPrompt';

export * from './types';
export { buildMakerPrompt } from './makerPrompt';
export { buildBosl2Prompt } from './bosl2Prompt';
export { buildVanillaPrompt } from './vanillaPrompt';
export { buildCompactPrompt } from './compactPrompt';

export interface BuildSystemPromptOptions {
  profile?: AiPromptProfile;
  customPrompt?: string;
}

export function buildSystemPrompt(options: BuildSystemPromptOptions = {}): string {
  const { profile = 'maker', customPrompt } = options;

  let basePrompt: string;
  switch (profile) {
    case 'bosl2':
      basePrompt = buildBosl2Prompt();
      break;
    case 'vanilla':
      basePrompt = buildVanillaPrompt();
      break;
    case 'compact':
      basePrompt = buildCompactPrompt();
      break;
    case 'custom':
      basePrompt = customPrompt?.trim() || buildMakerPrompt();
      break;
    case 'maker':
    default:
      basePrompt = buildMakerPrompt();
      break;
  }

  // If a custom prompt is provided alongside a standard profile, append it as custom instructions
  if (profile !== 'custom' && customPrompt?.trim()) {
    return `${basePrompt}\n\n### User Custom Instructions:\n${customPrompt.trim()}\n`;
  }

  return basePrompt;
}
