import type { TaskResponse } from '../../types/api';

/** "N left" / "Last" badge for occurrences of a recurring series that has an end date or count. */
export function RemainingOccurrencesBadge({ task }: { task: TaskResponse }) {
  const remaining = task.remainingOccurrences;
  if (remaining == null || remaining < 1 || task.completedAt) return null;

  const isLast = remaining === 1 && !task.remainingOccurrencesCapped;
  const count = task.remainingOccurrencesCapped ? `${remaining}+` : `${remaining}`;
  return (
    <span
      data-testid="remaining-occurrences"
      className={`text-xs px-1.5 py-0.5 rounded flex-shrink-0 whitespace-nowrap ${
        isLast
          ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
          : 'bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400'
      }`}
      title={isLast ? 'Last occurrence of this series' : `${count} occurrences left, including this one`}
    >
      {isLast ? 'Last occurrence' : `${count} left`}
    </span>
  );
}
