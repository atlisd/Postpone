import { useRef } from 'react';
import { Check } from 'lucide-react';
import { toast } from 'sonner';
import { updateProfile } from '../../api/auth';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme } from '../../contexts/ThemeContext';
import { COLOR_THEMES, type ColorThemeId } from '../../lib/colorThemes';
import { priorityFlag } from '../../lib/priorities';

const sections = [
  { group: 'color', label: 'Colors' },
  { group: 'accessible', label: 'Easier to see and read' },
] as const;

/**
 * Miniature task list drawn in the given theme. It picks its classes from `dark` rather than
 * using `dark:` variants, because those follow the page's mode and not this element's.
 */
function ThemePreview({ id, dark }: { id: ColorThemeId; dark: boolean }) {
  const title = dark ? 'bg-gray-300' : 'bg-gray-700';
  const box = dark ? 'border-gray-600' : 'border-gray-300';
  return (
    <div
      data-color-theme={id}
      className={`flex-1 min-w-0 flex ${dark ? 'dark bg-gray-900' : 'bg-white'}`}
    >
      <div className={`w-3 shrink-0 border-r ${dark ? 'bg-gray-900 border-gray-700' : 'bg-gray-200 border-gray-200'}`} />
      <div className="flex-1 min-w-0">
        <div className="px-2 py-1 border-b bg-group-header border-group-border text-group-title text-xs font-semibold">
          {dark ? 'Dark' : 'Light'}
        </div>
        <div className="px-2 py-2 space-y-2 text-[10px] leading-none font-bold">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 shrink-0 rounded-sm bg-blue-500 text-on-accent flex items-center justify-center">
              <Check size={8} strokeWidth={4} />
            </span>
            <span className={`h-1 w-10 rounded-full opacity-50 ${title}`} />
          </div>
          <div className="flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 shrink-0 rounded-sm border ${box}`} />
            <span className={`h-1 w-7 rounded-full ${title}`} />
            <span className="text-priority-high">{priorityFlag(3)}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 shrink-0 rounded-sm border ${box}`} />
            <span className={`h-1 w-7 rounded-full ${title}`} />
            <span className="text-priority-medium">{priorityFlag(2)}</span>
          </div>
          <div className="w-fit px-1.5 py-1 rounded bg-blue-600 text-on-accent font-medium">Add</div>
        </div>
      </div>
    </div>
  );
}

export function ColorThemePicker() {
  const { user, refreshUser } = useAuth();
  const { colorTheme, setColorTheme } = useTheme();
  // Only the latest pick may touch the UI when its request ends
  const latestPick = useRef(0);

  const handleSelect = async (id: ColorThemeId) => {
    const previous = colorTheme;
    const pick = ++latestPick.current;
    setColorTheme(id);
    try {
      // appName is always overwritten by the API, so send the saved value along.
      await updateProfile({ colorTheme: id, appName: user?.appName ?? null });
      if (pick === latestPick.current) await refreshUser();
    } catch {
      if (pick === latestPick.current) setColorTheme(previous);
      toast.error('Failed to save color theme');
    }
  };

  return (
    <div role="radiogroup" aria-labelledby="color-theme-heading" className="space-y-3 pt-2">
      <div>
        <h3 id="color-theme-heading" className="text-sm font-medium text-gray-900 dark:text-white">Color theme</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Saved to your account and used on all your devices. Every theme has a light and a dark version.
        </p>
      </div>

      {sections.map((section) => (
        <div key={section.group} className="space-y-2">
          <h4 className="text-xs font-medium text-gray-500 dark:text-gray-400">{section.label}</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {COLOR_THEMES.filter((t) => t.group === section.group).map((t) => {
              const selected = colorTheme === t.id;
              return (
                <label
                  key={t.id}
                  className={`block cursor-pointer rounded-lg border overflow-hidden transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-blue-500 ${
                    selected
                      ? 'border-blue-600 dark:border-blue-400 ring-1 ring-blue-600 dark:ring-blue-400'
                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600'
                  }`}
                >
                  <input
                    type="radio"
                    name="color-theme"
                    value={t.id}
                    checked={selected}
                    onChange={() => handleSelect(t.id)}
                    aria-label={`${t.label}: ${t.description}`}
                    className="sr-only"
                  />
                  <div aria-hidden="true" className="flex">
                    <ThemePreview id={t.id} dark={false} />
                    <ThemePreview id={t.id} dark />
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-gray-200 dark:border-gray-700">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-gray-900 dark:text-white">{t.label}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{t.description}</p>
                    </div>
                    {selected && <Check size={16} className="shrink-0 text-blue-600 dark:text-blue-400" />}
                  </div>
                </label>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
