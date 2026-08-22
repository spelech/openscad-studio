import { useSettings, updateSetting } from '../stores/settingsStore';
import { PROMPT_PROFILE_LIST, type AiPromptProfile } from '../prompts';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from './ui';

interface PromptProfileSelectorProps {
  disabled?: boolean;
  compact?: boolean;
}

export function PromptProfileSelector({
  disabled = false,
  compact = false,
}: PromptProfileSelectorProps) {
  const [settings] = useSettings();
  const currentProfile = settings.ai?.promptProfile ?? 'maker';

  const handleProfileChange = (value: string) => {
    updateSetting('ai', {
      promptProfile: value as AiPromptProfile,
    });
  };

  return (
    <div className="relative inline-flex items-center">
      <Select value={currentProfile} onValueChange={handleProfileChange} disabled={disabled}>
        <SelectTrigger
          className={`h-7 text-xs font-mono font-medium rounded-md px-2 py-0 transition-colors border ${
            compact ? 'max-w-[120px]' : 'max-w-[160px]'
          }`}
          style={{
            backgroundColor: 'var(--bg-secondary, rgba(128, 128, 128, 0.1))',
            borderColor: 'var(--border-subtle, rgba(128, 128, 128, 0.2))',
            color: 'var(--text-secondary)',
          }}
          title={`Active Prompt Profile: ${
            PROMPT_PROFILE_LIST.find((p) => p.id === currentProfile)?.label ?? currentProfile
          }`}
        >
          <SelectValue placeholder="Prompt Profile">
            {PROMPT_PROFILE_LIST.find((p) => p.id === currentProfile)?.shortLabel ?? currentProfile}
          </SelectValue>
        </SelectTrigger>
        <SelectContent align="end" className="w-64">
          {PROMPT_PROFILE_LIST.map((profile) => (
            <SelectItem key={profile.id} value={profile.id}>
              <div className="flex flex-col py-0.5 text-left">
                <span className="font-medium text-xs text-primary">{profile.label}</span>
                <span className="text-[11px] text-tertiary font-sans leading-tight mt-0.5">
                  {profile.description}
                </span>
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
