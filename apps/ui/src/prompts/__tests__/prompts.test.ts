import {
  buildSystemPrompt,
  buildMakerPrompt,
  buildBosl2Prompt,
  buildVanillaPrompt,
  buildCompactPrompt,
  PROMPT_PROFILES,
  PROMPT_PROFILE_LIST,
} from '../index';

describe('AI Prompt Profiles & System Prompt Builder', () => {
  it('defines all required prompt profiles in catalog', () => {
    expect(PROMPT_PROFILE_LIST.map((p) => p.id)).toEqual([
      'maker',
      'bosl2',
      'vanilla',
      'compact',
      'custom',
    ]);
    expect(PROMPT_PROFILES.maker.label).toContain('3D Printing');
    expect(PROMPT_PROFILES.bosl2.label).toContain('BOSL2');
    expect(PROMPT_PROFILES.vanilla.label).toContain('Vanilla');
    expect(PROMPT_PROFILES.compact.label).toContain('Compact');
    expect(PROMPT_PROFILES.custom.label).toContain('Custom');
  });

  it('builds maker prompt with epsilon rules and 3D printing tolerances', () => {
    const prompt = buildMakerPrompt();
    expect(prompt).toContain('Epsilon Overlap Rule');
    expect(prompt).toContain('eps = 0.01;');
    expect(prompt).toContain('Press / Tight Fit');
    expect(prompt).toContain('Sliding / Interlocking Fit');
    expect(prompt).toContain('get_diagnostics');
    expect(prompt).toContain('@studio');
    expect(prompt).toContain('cube');
    expect(prompt).toContain('hull()');
  });

  it('builds BOSL2 prompt with attachment and fastener references', () => {
    const prompt = buildBosl2Prompt();
    expect(prompt).toContain('include <BOSL2/std.scad>');
    expect(prompt).toContain('cuboid(');
    expect(prompt).toContain('attach(');
    expect(prompt).toContain('metric_bolt');
    expect(prompt).toContain('teardrop(');
    expect(prompt).toContain('Epsilon Overlap Rule');
  });

  it('builds vanilla prompt with full CSG reference', () => {
    const prompt = buildVanillaPrompt();
    expect(prompt).toContain('OpenSCAD AI Assistant (Vanilla / Comprehensive)');
    expect(prompt).toContain('linear_extrude');
    expect(prompt).toContain('rotate_extrude');
    expect(prompt).toContain('minkowski()');
    expect(prompt).toContain('offset(');
    expect(prompt).toContain('hull()');
  });

  it('builds compact prompt for fast local models', () => {
    const prompt = buildCompactPrompt();
    expect(prompt).toContain('OpenSCAD AI Assistant (Compact)');
    expect(prompt.length).toBeLessThan(buildMakerPrompt().length / 2);
  });

  it('buildSystemPrompt defaults to maker profile', () => {
    const defaultPrompt = buildSystemPrompt();
    expect(defaultPrompt).toContain('3D Printing & Maker Expert');
  });

  it('buildSystemPrompt switches profile properly', () => {
    expect(buildSystemPrompt({ profile: 'bosl2' })).toContain('BOSL2 Advanced Parametric CAD');
    expect(buildSystemPrompt({ profile: 'vanilla' })).toContain('Vanilla / Comprehensive');
    expect(buildSystemPrompt({ profile: 'compact' })).toContain('Compact');
  });

  it('appends custom instructions when customPrompt is provided with standard profile', () => {
    const prompt = buildSystemPrompt({
      profile: 'maker',
      customPrompt: 'Always use M4 bolts with 4.5mm hole clearance.',
    });
    expect(prompt).toContain('3D Printing & Maker Expert');
    expect(prompt).toContain('User Custom Instructions:');
    expect(prompt).toContain('Always use M4 bolts with 4.5mm hole clearance.');
  });

  it('uses custom prompt as base when profile is custom', () => {
    const prompt = buildSystemPrompt({
      profile: 'custom',
      customPrompt: 'You are a minimalist SCAD bot.',
    });
    expect(prompt).toBe('You are a minimalist SCAD bot.');
  });
});
