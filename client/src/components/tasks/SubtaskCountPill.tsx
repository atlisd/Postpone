import type { TaskResponse } from '../../types/api';

/** "done/total" subtask counter. Renders nothing when the task has no subtasks. */
export function SubtaskCountPill({ task, onTint = false, className = '' }: {
  task: TaskResponse;
  /** Set when placed on a project-colored background, where the light blue fill would blend in. */
  onTint?: boolean;
  className?: string;
}) {
  const total = task.subtasks.length;
  if (total === 0) return null;

  const done = task.subtasks.filter(s => s.isCompleted).length;
  return (
    <span
      data-testid="subtask-count"
      className={`flex-shrink-0 rounded-full px-1.5 py-0.5 text-[11px] leading-none font-medium tabular-nums text-blue-700 dark:text-blue-300 ${
        onTint ? 'bg-white dark:bg-blue-900/60' : 'bg-blue-100 dark:bg-blue-900/40'
      } ${className}`}
    >
      {done}/{total}
    </span>
  );
}
