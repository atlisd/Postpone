import { useEffect, useState, useSyncExternalStore } from 'react';
import { dayCount } from '../../lib/multiDay';
import { getPendingCompletion, subscribePendingCompletion, type PendingCompletion } from '../../lib/confirmCompletion';

/** Asks before completing a multi-day task. Mounted once in AppShell; opened by confirmCompletion(). */
export function ConfirmMultiDayCompleteModal() {
  const pending = useSyncExternalStore(subscribePendingCompletion, getPendingCompletion);
  return pending && <ModalContent pending={pending} />;
}

function ModalContent({ pending: { task, answer } }: { pending: PendingCompletion }) {
  const [dontAskAgain, setDontAskAgain] = useState(false);

  useEffect(() => {
    // Captured on window so Escape closes only this dialog, not the task pane behind it
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      answer(false);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [answer]);

  return (
    // data-opens-task keeps the task pane open while this is answered
    <div data-opens-task className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <div className="absolute inset-0 bg-black/50" onClick={() => answer(false)} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="multi-day-complete-title"
        className="relative bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-sm p-5"
      >
        <h3 id="multi-day-complete-title" className="text-base font-semibold text-gray-900 dark:text-white mb-2">
          Complete all {dayCount(task)} days?
        </h3>
        <p className="text-sm text-gray-600 dark:text-gray-400 mb-3 break-words">
          This completes “{task.title}” and removes all of its days from your lists.
        </p>
        <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
          Unlike other tasks, you don't need to tick off each day. Days disappear on their own as they pass.
        </p>
        <label className="flex items-center gap-2 mb-5 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
          <input
            type="checkbox"
            checked={dontAskAgain}
            onChange={e => setDontAskAgain(e.target.checked)}
            className="w-4 h-4 accent-blue-600"
          />
          Don't show this again
        </label>
        <div className="flex items-center justify-end gap-2">
          <button
            onClick={() => answer(false)}
            className="px-3 py-1.5 text-sm text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-md transition-colors"
          >
            Cancel
          </button>
          <button
            autoFocus
            onClick={() => answer(true, dontAskAgain)}
            className="px-3 py-1.5 text-sm bg-blue-600 hover:bg-blue-700 text-on-accent rounded-md transition-colors font-medium"
          >
            Complete all days
          </button>
        </div>
      </div>
    </div>
  );
}
