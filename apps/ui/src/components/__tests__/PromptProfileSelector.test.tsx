/** @jest-environment jsdom */

import { screen, render } from '@testing-library/react';
import { PromptProfileSelector } from '../PromptProfileSelector';
import { loadSettings, updateSetting } from '../../stores/settingsStore';

describe('PromptProfileSelector', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders with default Maker 3D profile', () => {
    render(<PromptProfileSelector />);
    expect(screen.getByText('3D Maker')).toBeInTheDocument();
  });

  it('updates settings when profile changes', () => {
    render(<PromptProfileSelector />);

    updateSetting('ai', { promptProfile: 'bosl2' });
    const settings = loadSettings();
    expect(settings.ai.promptProfile).toBe('bosl2');
  });
});
