export type AiPromptProfile = 'maker' | 'bosl2' | 'vanilla' | 'compact' | 'custom';

export interface PromptProfileDefinition {
  id: AiPromptProfile;
  label: string;
  shortLabel: string;
  description: string;
  badgeText: string;
}

export const PROMPT_PROFILES: Record<AiPromptProfile, PromptProfileDefinition> = {
  maker: {
    id: 'maker',
    label: '3D Printing & Maker Expert',
    shortLabel: '3D Maker',
    description:
      'Vanilla OpenSCAD with 3D print tolerances (snap/sliding fits), Epsilon manifold rules, Customizer controls, and mandatory diagnostic checks.',
    badgeText: 'Maker 3D',
  },
  bosl2: {
    id: 'bosl2',
    label: 'BOSL2 Advanced Parametric',
    shortLabel: 'BOSL2',
    description:
      'Modern CAD with BOSL2 library modules: attachments, rounded cuboids, chamfered cylinders, screws, and threads.',
    badgeText: 'BOSL2 CAD',
  },
  vanilla: {
    id: 'vanilla',
    label: 'Vanilla OpenSCAD (Comprehensive)',
    shortLabel: 'Vanilla',
    description:
      'Pure standard OpenSCAD with comprehensive CSG operations (hull, minkowski, offset, list comprehensions, and math modeling).',
    badgeText: 'Vanilla',
  },
  compact: {
    id: 'compact',
    label: 'Compact (Fast / Local Models)',
    shortLabel: 'Compact',
    description:
      'Token-efficient, focused prompt optimized for smaller local models (Ollama, LiteLLM, 7B/14B).',
    badgeText: 'Compact',
  },
  custom: {
    id: 'custom',
    label: 'Custom System Prompt',
    shortLabel: 'Custom',
    description: 'User-defined instructions layered on top of core editing tools and rules.',
    badgeText: 'Custom',
  },
};

export const PROMPT_PROFILE_LIST: PromptProfileDefinition[] = [
  PROMPT_PROFILES.maker,
  PROMPT_PROFILES.bosl2,
  PROMPT_PROFILES.vanilla,
  PROMPT_PROFILES.compact,
  PROMPT_PROFILES.custom,
];
