import { useState } from 'react';
import { useNavigate, useLocation } from 'react-router';
import { CalendarDays, Search, SquareCheck, User } from 'lucide-react';
import { RefreshButton } from './RefreshButton';
import { useAuth } from '../../contexts/AuthContext';

const taskRoutes = ['/app/today', '/app/tomorrow', '/app/next7days', '/app/all', '/app/assigned', '/app/projects/', '/app/tags/'];

export function IconSidebar() {
  const { user, gravatarUrl } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [gravatarFailed, setGravatarFailed] = useState(false);

  const isTasksActive = taskRoutes.some(r => location.pathname.startsWith(r));
  const isCalendarActive = location.pathname === '/app/calendar';
  const isSearchActive = location.pathname === '/app/search';
  const isSettingsActive = location.pathname === '/app/settings';

  const rememberTaskRoute = () => {
    if (isTasksActive) localStorage.setItem('last-task-route', location.pathname);
  };

  const btnClass = (active: boolean) =>
    `flex items-center justify-center w-10 h-10 rounded-lg transition-colors ${
      active
        ? 'bg-blue-100 dark:bg-gray-700 text-blue-700 dark:text-gray-100'
        : 'text-gray-500 dark:text-gray-400 hover:bg-gray-300 dark:hover:bg-gray-800'
    }`;

  const effectiveAvatarUrl = (!gravatarFailed && gravatarUrl) ? gravatarUrl : user?.avatarUrl;

  return (
    <aside className="hidden md:flex flex-col items-center w-14 py-3 gap-2 bg-gray-200 dark:bg-gray-900 border-r border-gray-200 dark:border-gray-700 flex-shrink-0 [@media(display-mode:standalone)]:rounded-tr-xl">
      {/* User avatar */}
      <button
        onClick={() => navigate('/app/settings')}
        className={`${btnClass(isSettingsActive)} mb-2`}
        title="Settings"
      >
        {effectiveAvatarUrl ? (
          <img
            src={effectiveAvatarUrl}
            alt={user?.displayName}
            className="w-7 h-7 rounded-full object-cover"
            onError={() => setGravatarFailed(true)}
          />
        ) : user?.displayName ? (
          <span className={`w-7 h-7 rounded-full flex items-center justify-center text-sm font-semibold ${
            isSettingsActive
              ? 'bg-blue-600 text-on-accent'
              : 'bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-300'
          }`}>
            {user.displayName[0].toUpperCase()}
          </span>
        ) : (
          <User size={18} />
        )}
      </button>

      {/* Tasks */}
      <button
        onClick={() => {
          const saved = localStorage.getItem('last-task-route');
          const dest = (saved && taskRoutes.some(r => saved.startsWith(r))) ? saved : '/app/today';
          navigate(dest);
        }}
        className={btnClass(isTasksActive)}
        title="Tasks"
      >
        <SquareCheck size={20} />
      </button>

      {/* Calendar */}
      <button
        onClick={() => {
          rememberTaskRoute();
          navigate('/app/calendar');
        }}
        className={btnClass(isCalendarActive)}
        title="Calendar"
      >
        <CalendarDays size={20} />
      </button>

      {/* Search */}
      <button
        onClick={() => {
          if (isSearchActive) return; // keep the current search
          rememberTaskRoute();
          navigate('/app/search');
        }}
        className={btnClass(isSearchActive)}
        title="Search"
      >
        <Search size={20} />
      </button>

      {/* Reconnect + refetch (installed web apps have no browser refresh button) */}
      <div className="mt-auto">
        <RefreshButton />
      </div>
    </aside>
  );
}
