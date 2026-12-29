import type { TaskResponse } from '../../types/api';
import { dayLabel, isMultiDay, rowDay } from '../../lib/multiDay';

/** "Day 2/3" on a row for one day of a multi-day task, or "3 days" when the row stands for all of it. */
export function MultiDayBadge({ task, day }: { task: TaskResponse; day?: string }) {
  if (!isMultiDay(task)) return null;
  return (
    <span
      data-testid="multi-day"
      className="text-xs px-1.5 py-0.5 rounded flex-shrink-0 whitespace-nowrap bg-gray-100 text-gray-500 dark:bg-gray-700 dark:text-gray-400"
    >
      {dayLabel(task, day ?? rowDay(task))}
    </span>
  );
}
