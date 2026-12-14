// Three explicit options instead of a mysterious toggle: light, dark, or follow the OS.
import { Monitor, Moon, Palette, Sun } from 'lucide-react';
import type { ThemePreference } from '../lib/theme';

interface ThemeOption { value: ThemePreference; label: string; hint: string; Icon: typeof Sun }

const THEMES: readonly ThemeOption[] = [
  { value: 'light', label: '浅色', hint: '使用浅色界面', Icon: Sun },
  { value: 'dark', label: '深色', hint: '使用深色界面', Icon: Moon },
  { value: 'system', label: '系统', hint: '跟随系统外观', Icon: Monitor },
];

interface Props {
  value: ThemePreference;
  onChange: (next: ThemePreference) => void;
  tone?: 'plain' | 'rail';
}

export function ThemePicker({ value, onChange, tone = 'plain' }: Props) {
  return (
    <div className={'theme-picker' + (tone === 'rail' ? ' theme-picker-rail' : '')} role="group" aria-label="界面主题">
      <span className="theme-picker-label" aria-hidden="true"><Palette size={13} aria-hidden="true" />外观</span>
      <div className="theme-picker-options">
        {THEMES.map(({ value: option, label, hint, Icon }) => {
          const active = value === option;
          return (
            <button key={option} type="button" className="theme-picker-option" aria-pressed={active}
              title={hint} aria-label={hint} data-theme-option={option} onClick={() => onChange(option)}>
              <Icon size={14} strokeWidth={1.9} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
