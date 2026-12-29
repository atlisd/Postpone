import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '../../contexts/AuthContext';
import { useTheme, type ThemeMode } from '../../contexts/ThemeContext';
import { updateProfile, setPushoverKey, changePassword, setNotificationPreferences } from '../../api/auth';
import { Settings, Bell, Lock, Monitor, Sun, Moon, Users, Home, User, Tag, RefreshCw, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useLocale, SUPPORTED_LOCALES } from '../../contexts/LocaleContext';
import { checkForUpdate } from '../../hooks/useVersionCheck';
import { ColorThemePicker } from './ColorThemePicker';
import { TagsSettings } from './TagsSettings';
import { formatCountdown, DEFAULT_COUNTDOWN_PRECISION, COUNTDOWN_OFF } from '../../lib/dates';

const themeOptions: { value: ThemeMode; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'auto', label: 'Auto', icon: Monitor },
];

// Fixed reference points so the preview is deterministic. All-day tasks count
// from midnight (matching formatTimeUntilDue); timed tasks count from "now".
const PREVIEW_TODAY = new Date(2026, 0, 1);
const PREVIEW_NOW = new Date(2026, 0, 1, 9, 0);
const countdownSamples: { title: string; end: Date; timed: boolean }[] = [
  { title: 'Water the plants', end: new Date(2026, 0, 10), timed: false },
  { title: 'Dentist appointment', end: new Date(2026, 0, 3, 14, 30), timed: true },
  { title: 'Renew car insurance', end: new Date(2026, 2, 19), timed: false },
  { title: 'Renew passport', end: new Date(2027, 1, 12), timed: false },
];
const precisionOptions = [1, 2, 3, COUNTDOWN_OFF] as const;

type SettingsTab = 'profile' | 'appearance' | 'notifications' | 'tags' | 'password' | 'households' | 'admin';
const settingsTabs: { id: SettingsTab; label: string; icon: LucideIcon; adminOnly?: boolean }[] = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'appearance', label: 'Appearance', icon: Monitor },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'tags', label: 'Tags', icon: Tag },
  { id: 'password', label: 'Password', icon: Lock },
  { id: 'households', label: 'Households', icon: Home },
  { id: 'admin', label: 'Admin', icon: Users, adminOnly: true },
];

export function SettingsPage() {
  const { user, refreshUser, logout } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { theme, setTheme } = useTheme();
  const { formatHourShort } = useLocale();
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [appName, setAppName] = useState(user?.appName ?? '');
  const [timezone, setTimezone] = useState(user?.timezone ?? 'UTC');
  const [locale, setLocaleState] = useState(user?.locale ?? 'en');
  const [useGravatar, setUseGravatar] = useState(user?.useGravatar ?? false);
  const [showAllTasksList, setShowAllTasksList] = useState(user?.showAllTasksList ?? true);
  const [showPriorityTasksList, setShowPriorityTasksList] = useState(user?.showPriorityTasksList ?? false);
  const [hideCompletedInCalendar, setHideCompletedInCalendar] = useState(user?.hideCompletedInCalendar ?? false);
  const [pushoverKey, setPushoverKeyState] = useState(user?.pushoverUserKey ?? '');
  const [overdueNotificationsEnabled, setOverdueNotificationsEnabled] = useState(user?.overdueNotificationsEnabled ?? true);
  const [overdueNotificationHour, setOverdueNotificationHour] = useState(user?.overdueNotificationHour ?? 8);
  const [overdueNotificationMinute, setOverdueNotificationMinute] = useState(user?.overdueNotificationMinute ?? 0);
  const [todayNotificationsEnabled, setTodayNotificationsEnabled] = useState(user?.todayNotificationsEnabled ?? true);
  const [todayNotificationHour, setTodayNotificationHour] = useState(user?.todayNotificationHour ?? 8);
  const [todayNotificationMinute, setTodayNotificationMinute] = useState(user?.todayNotificationMinute ?? 0);
  const [todayNotificationWeekendHour, setTodayNotificationWeekendHour] = useState(user?.todayNotificationWeekendHour ?? 8);
  const [todayNotificationWeekendMinute, setTodayNotificationWeekendMinute] = useState(user?.todayNotificationWeekendMinute ?? 0);
  const [todayNotificationsGrouped, setTodayNotificationsGrouped] = useState(user?.todayNotificationsGrouped ?? false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [countdownPrecision, setCountdownPrecision] = useState(user?.countdownPrecision ?? DEFAULT_COUNTDOWN_PRECISION);

  const handleCountdownPrecision = async (value: number) => {
    const previous = countdownPrecision;
    setCountdownPrecision(value);
    try {
      // appName is always overwritten by the API, so send the saved value along.
      await updateProfile({ countdownPrecision: value, appName: user?.appName ?? null });
      await refreshUser();
    } catch {
      setCountdownPrecision(previous);
      toast.error('Failed to update countdown precision');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateProfile({ displayName, timezone, locale, useGravatar, showAllTasksList, showPriorityTasksList, hideCompletedInCalendar, appName: appName || null });
      await refreshUser();
      toast.success('Profile updated');
    } catch {
      toast.error('Failed to update profile');
    } finally {
      setSaving(false);
    }
  };

  const handleSavePushover = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await setPushoverKey(pushoverKey || null);
      await refreshUser();
      toast.success('Pushover key updated');
    } catch {
      toast.error('Failed to update Pushover key');
    }
  };

  const handleSaveNotificationPreferences = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await setNotificationPreferences({
        overdueNotificationsEnabled,
        overdueNotificationHour,
        overdueNotificationMinute,
        todayNotificationsEnabled,
        todayNotificationHour,
        todayNotificationMinute,
        todayNotificationWeekendHour,
        todayNotificationWeekendMinute,
        todayNotificationsGrouped,
      });
      await refreshUser();
      toast.success('Notification preferences saved');
    } catch {
      toast.error('Failed to save notification preferences');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }
    if (newPassword.length < 6) {
      toast.error('Password must be at least 6 characters');
      return;
    }
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Password changed');
    } catch {
      toast.error('Failed to change password. Check your current password.');
    }
  };

  const timezones = Intl.supportedValuesOf('timeZone');

  const visibleTabs = settingsTabs.filter(t => !t.adminOnly || user?.isAdmin);
  const requestedTab = searchParams.get('tab');
  const activeTab: SettingsTab = visibleTabs.find(t => t.id === requestedTab)?.id ?? 'profile';
  const selectTab = (id: SettingsTab) => setSearchParams(id === 'profile' ? {} : { tab: id }, { replace: true });

  // On narrow screens the tab row scrolls horizontally; keep the active tab visible.
  const tabListRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    tabListRef.current
      ?.querySelector<HTMLElement>(`#settings-tab-${activeTab}`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTab]);

  async function handleCheckForUpdate() {
    setCheckingUpdate(true);
    const result = await checkForUpdate();
    setCheckingUpdate(false);
    // 'available' shows its own toast with the Update button
    if (result === 'current') toast.success("You're on the latest version");
    else if (result === 'failed') toast.error('Could not check for updates');
  }

  return (
    <div className="max-w-4xl mx-auto px-6 py-8 space-y-6">
      <div className="flex items-center gap-3">
        <Settings size={24} className="text-blue-600" />
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Settings</h1>
      </div>

      <div className="flex flex-col md:flex-row gap-6 md:gap-10">
      <div ref={tabListRef} role="tablist" aria-label="Settings sections" className="flex md:flex-col md:w-44 shrink-0 md:gap-0.5 overflow-x-auto md:overflow-visible [scrollbar-width:none] border-b md:border-b-0 border-gray-200 dark:border-gray-700 md:self-start">
        {visibleTabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`settings-tab-${id}`}
            aria-selected={activeTab === id}
            aria-controls={`settings-panel-${id}`}
            onClick={() => selectTab(id)}
            className={`flex items-center gap-2 px-3 py-2 -mb-px md:mb-0 text-sm whitespace-nowrap border-b-2 md:border-b-0 md:rounded-md text-left transition-colors ${
              activeTab === id
                ? 'border-blue-600 text-blue-700 dark:border-blue-400 dark:text-blue-300 font-medium md:bg-blue-50 md:dark:bg-gray-800'
                : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 hover:border-gray-300 dark:hover:border-gray-600 md:hover:bg-gray-100 md:dark:hover:bg-gray-800/60'
            }`}
          >
            <Icon size={16} />
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 min-w-0 max-w-2xl space-y-6">
      <div role="tabpanel" id={`settings-panel-${activeTab}`} aria-labelledby={`settings-tab-${activeTab}`}>
      {/* Profile */}
      {activeTab === 'profile' && (
      <form onSubmit={handleSaveProfile} className="space-y-4">

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Display name</label>
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">App name</label>
          <input
            value={appName}
            onChange={(e) => setAppName(e.target.value)}
            placeholder="Postpone"
            className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
          />
          <p className="text-xs text-gray-500 mt-1">Replaces "Postpone" in the sidebar header. Leave blank to use the default.</p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Timezone</label>
          <select
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
          >
            {timezones.map(tz => (
              <option key={tz} value={tz}>{tz}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Language & format</label>
          <select
            value={locale}
            onChange={(e) => setLocaleState(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
          >
            {SUPPORTED_LOCALES.map(l => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
          <p className="text-xs text-gray-500 mt-1">Controls date, time, and number formatting throughout the app.</p>
        </div>

        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={useGravatar}
            onChange={(e) => setUseGravatar(e.target.checked)}
            className="w-4 h-4 rounded border-gray-300 text-blue-600"
          />
          <span className="text-sm text-gray-700 dark:text-gray-300">Use Gravatar profile picture</span>
        </label>
        <p className="text-xs text-gray-500 -mt-2">Gravatar uses your email address to find a profile picture at gravatar.com</p>

        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={showAllTasksList}
            onChange={(e) => setShowAllTasksList(e.target.checked)}
            className="w-4 h-4 rounded border-gray-300 text-blue-600"
          />
          <span className="text-sm text-gray-700 dark:text-gray-300">Show "All Tasks" in the sidebar</span>
        </label>

        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={showPriorityTasksList}
            onChange={(e) => setShowPriorityTasksList(e.target.checked)}
            className="w-4 h-4 rounded border-gray-300 text-blue-600"
          />
          <span className="text-sm text-gray-700 dark:text-gray-300">Show "Priority Tasks" in the sidebar</span>
        </label>

        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={hideCompletedInCalendar}
            onChange={(e) => setHideCompletedInCalendar(e.target.checked)}
            className="w-4 h-4 rounded border-gray-300 text-blue-600"
          />
          <span className="text-sm text-gray-700 dark:text-gray-300">Hide completed tasks in calendar views</span>
        </label>

        <button
          type="submit"
          disabled={saving}
          className="px-4 py-2 text-sm bg-blue-600 text-on-accent rounded-md hover:bg-blue-700 disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save profile'}
        </button>
      </form>
      )}

      {/* Appearance */}
      {activeTab === 'appearance' && (
      <div className="space-y-4">
        <h3 className="text-sm font-medium text-gray-900 dark:text-white">Mode</h3>
        <div className="flex gap-2">
          {themeOptions.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              onClick={() => setTheme(value)}
              className={`flex items-center gap-2 px-4 py-2 text-sm rounded-md border transition-colors ${
                theme === value
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-gray-700 dark:text-gray-100 dark:border-gray-400'
                  : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'
              }`}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-gray-500">
          {theme === 'auto' ? 'Follows your system preference.' : `Always ${theme}.`} Remembered on this device.
        </p>

        <ColorThemePicker />

        <div className="space-y-3 pt-2">
          <div>
            <h3 className="text-sm font-medium text-gray-900 dark:text-white">Countdown precision</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              How many units the "time until due" badge on tasks shows.
            </p>
          </div>

          <div className="flex gap-2">
            {precisionOptions.map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => handleCountdownPrecision(value)}
                aria-pressed={countdownPrecision === value}
                className={`flex flex-col items-start gap-1 px-3 py-2 text-sm rounded-md border transition-colors ${
                  countdownPrecision === value
                    ? 'border-blue-600 bg-blue-50 text-blue-700 dark:bg-gray-700 dark:text-gray-100 dark:border-gray-400'
                    : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'
                }`}
              >
                <span>{value === COUNTDOWN_OFF ? 'Off' : `${value} ${value === 1 ? 'unit' : 'units'}`}</span>
                {value === COUNTDOWN_OFF ? (
                  <span className="text-xs py-0.5 text-gray-400 dark:text-gray-500">No badge</span>
                ) : (
                  <span className="text-xs px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-600 text-gray-500 dark:text-gray-300">
                    {formatCountdown(PREVIEW_TODAY, new Date(2027, 1, 12), value, false)}
                  </span>
                )}
              </button>
            ))}
          </div>

          <div className="rounded-md border border-gray-200 dark:border-gray-700 divide-y divide-gray-100 dark:divide-gray-700" data-testid="countdown-preview">
            <p className="px-3 py-1.5 text-xs text-gray-400 dark:text-gray-500">Preview</p>
            {countdownSamples.map((sample) => (
              <div key={sample.title} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-sm text-gray-700 dark:text-gray-300 truncate">{sample.title}</span>
                {countdownPrecision !== COUNTDOWN_OFF && (
                  <span className="shrink-0 text-xs px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400">
                    {formatCountdown(sample.timed ? PREVIEW_NOW : PREVIEW_TODAY, sample.end, countdownPrecision, sample.timed)}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      )}

      {/* Tags */}
      {activeTab === 'tags' && <TagsSettings />}

      {/* Households */}
      {activeTab === 'households' && (
      <div className="space-y-4">
        <p className="text-sm text-gray-600 dark:text-gray-400">Share projects with the people you live with.</p>
        <button
          type="button"
          onClick={() => navigate('/app/households')}
          className="px-4 py-2 text-sm bg-blue-600 text-on-accent rounded-md hover:bg-blue-700"
        >
          Manage households
        </button>
      </div>
      )}

      {/* Administration (admin only) */}
      {activeTab === 'admin' && user?.isAdmin && (
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">Create, edit and remove user accounts on this server.</p>
          <button
            type="button"
            onClick={() => navigate('/app/admin/users')}
            className="px-4 py-2 text-sm bg-blue-600 text-on-accent rounded-md hover:bg-blue-700"
          >
            Manage users
          </button>
        </div>
      )}

      {/* Notifications */}
      {activeTab === 'notifications' && (
      <div className="space-y-8">
      <form onSubmit={handleSavePushover} className="space-y-4">
        <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Pushover</h3>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Pushover User Key</label>
          <input
            value={pushoverKey}
            onChange={(e) => setPushoverKeyState(e.target.value)}
            placeholder="Enter your Pushover user key"
            className="w-full px-3 py-2 text-sm font-mono border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
          />
          <p className="text-xs text-gray-500 mt-1">
            Get your user key from pushover.net. You'll receive notifications for tasks due today.
          </p>
        </div>

        <button type="submit" className="px-4 py-2 text-sm bg-blue-600 text-on-accent rounded-md hover:bg-blue-700">
          Save Pushover key
        </button>
      </form>

      {/* Overdue notification preferences */}
      <form onSubmit={handleSaveNotificationPreferences} className="space-y-4">
        <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Overdue task notifications</h3>

        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={overdueNotificationsEnabled}
            onChange={(e) => setOverdueNotificationsEnabled(e.target.checked)}
            className="w-4 h-4 rounded border-gray-300 text-blue-600"
          />
          <span className="text-sm text-gray-700 dark:text-gray-300">Notify me about overdue tasks</span>
        </label>

        <div className={overdueNotificationsEnabled ? '' : 'opacity-50 pointer-events-none'}>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Send overdue notifications at</label>
          <div className="flex items-center gap-1">
            <select
              value={overdueNotificationHour}
              onChange={(e) => setOverdueNotificationHour(Number(e.target.value))}
              disabled={!overdueNotificationsEnabled}
              className="px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
            >
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>{formatHourShort(h)}</option>
              ))}
            </select>
            <span className="text-sm text-gray-500 dark:text-gray-400">:</span>
            <select
              value={overdueNotificationMinute}
              onChange={(e) => setOverdueNotificationMinute(Number(e.target.value))}
              disabled={!overdueNotificationsEnabled}
              className="px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
            >
              {Array.from({ length: 12 }, (_, i) => i * 5).map((m) => (
                <option key={m} value={m}>{String(m).padStart(2, '0')}</option>
              ))}
            </select>
          </div>
        </div>

        <hr className="border-gray-200 dark:border-gray-700" />

        <h3 className="text-sm font-semibold text-gray-700 dark:text-gray-300">Today's task notifications</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400 -mt-2">Applies only to tasks with a date but no set time.</p>

        <label className="flex items-center gap-3 cursor-pointer">
          <input
            type="checkbox"
            checked={todayNotificationsEnabled}
            onChange={(e) => setTodayNotificationsEnabled(e.target.checked)}
            className="w-4 h-4 rounded border-gray-300 text-blue-600"
          />
          <span className="text-sm text-gray-700 dark:text-gray-300">Notify me about tasks for today</span>
        </label>

        <div className={todayNotificationsEnabled ? 'space-y-3' : 'space-y-3 opacity-50 pointer-events-none'}>
          <div className="flex gap-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Weekdays</label>
              <div className="flex items-center gap-1">
                <select
                  value={todayNotificationHour}
                  onChange={(e) => setTodayNotificationHour(Number(e.target.value))}
                  disabled={!todayNotificationsEnabled}
                  className="px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>{formatHourShort(h)}</option>
                  ))}
                </select>
                <span className="text-sm text-gray-500 dark:text-gray-400">:</span>
                <select
                  value={todayNotificationMinute}
                  onChange={(e) => setTodayNotificationMinute(Number(e.target.value))}
                  disabled={!todayNotificationsEnabled}
                  className="px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                >
                  {Array.from({ length: 12 }, (_, i) => i * 5).map((m) => (
                    <option key={m} value={m}>{String(m).padStart(2, '0')}</option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Weekends</label>
              <div className="flex items-center gap-1">
                <select
                  value={todayNotificationWeekendHour}
                  onChange={(e) => setTodayNotificationWeekendHour(Number(e.target.value))}
                  disabled={!todayNotificationsEnabled}
                  className="px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                >
                  {Array.from({ length: 24 }, (_, h) => (
                    <option key={h} value={h}>{formatHourShort(h)}</option>
                  ))}
                </select>
                <span className="text-sm text-gray-500 dark:text-gray-400">:</span>
                <select
                  value={todayNotificationWeekendMinute}
                  onChange={(e) => setTodayNotificationWeekendMinute(Number(e.target.value))}
                  disabled={!todayNotificationsEnabled}
                  className="px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                >
                  {Array.from({ length: 12 }, (_, i) => i * 5).map((m) => (
                    <option key={m} value={m}>{String(m).padStart(2, '0')}</option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={todayNotificationsGrouped}
              onChange={(e) => setTodayNotificationsGrouped(e.target.checked)}
              disabled={!todayNotificationsEnabled}
              className="w-4 h-4 rounded border-gray-300 text-blue-600"
            />
            <span className="text-sm text-gray-700 dark:text-gray-300">
              Group into a single notification
              <span className="block text-xs text-gray-500 dark:text-gray-400 font-normal">Send one summary instead of one notification per task</span>
            </span>
          </label>
        </div>

        <button type="submit" className="px-4 py-2 text-sm bg-blue-600 text-on-accent rounded-md hover:bg-blue-700">
          Save notification preferences
        </button>
      </form>
      </div>
      )}

      {/* Change Password */}
      {activeTab === 'password' && (
      <form onSubmit={handleChangePassword} className="space-y-4">

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Current password</label>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">New password</label>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Confirm new password</label>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-gray-200 dark:border-gray-700 rounded-md bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
          />
        </div>

        <button type="submit" className="px-4 py-2 text-sm bg-blue-600 text-on-accent rounded-md hover:bg-blue-700">
          Change password
        </button>
      </form>
      )}
      </div>

      {/* Sign out */}
      <div className="border-t border-gray-200 dark:border-gray-700 pt-6">
        <button
          onClick={() => { logout(); navigate('/login'); }}
          className="px-4 py-2 text-sm border border-red-300 dark:border-red-700 text-red-600 dark:text-red-400 rounded-md hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
        >
          Sign out
        </button>
      </div>

      {/* About */}
      <div className="border-t border-gray-200 dark:border-gray-700 pt-6 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <p className="text-xs text-gray-400 dark:text-gray-600">
            Postpone {import.meta.env.VITE_APP_VERSION ? `build ${import.meta.env.VITE_APP_VERSION}` : 'local dev'}
          </p>
          {/* The dev server has no version.json or service worker to check against */}
          {!import.meta.env.DEV && (
            <button
              type="button"
              onClick={handleCheckForUpdate}
              disabled={checkingUpdate}
              className="flex items-center gap-1 px-2 py-1 text-xs border border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 rounded-md hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50 transition-colors"
            >
              <RefreshCw size={12} className={checkingUpdate ? 'animate-spin' : ''} />
              {checkingUpdate ? 'Checking…' : 'Check for updates'}
            </button>
          )}
        </div>
        <a
          href="https://github.com/atlisd/Postpone"
          target="_blank"
          rel="noopener noreferrer"
          className="text-xs text-gray-400 dark:text-gray-600 hover:text-gray-600 dark:hover:text-gray-400 transition-colors"
        >
          GitHub
        </a>
      </div>
      </div>
      </div>
    </div>
  );
}
