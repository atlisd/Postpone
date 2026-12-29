import type { TaskResponse } from '../types/api';
import { isMultiDay, isOverdue } from './multiDay';

const SKIP_KEY = 'multi-day-complete-skip-confirm';

/** A completion waiting for the user's answer in ConfirmMultiDayCompleteModal. */
export interface PendingCompletion {
  task: TaskResponse;
  answer: (confirmed: boolean, dontAskAgain?: boolean) => void;
}

let pending: PendingCompletion | null = null;
const listeners = new Set<() => void>();

function setPending(next: PendingCompletion | null) {
  pending = next;
  listeners.forEach(notify => notify());
}

export const getPendingCompletion = () => pending;

export function subscribePendingCompletion(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Call before toggling a task's completion; resolves to whether to go ahead. Only completing a
 * multi-day task asks, since ticking one day completes them all. Overdue ones have no days left
 * to lose, so they don't ask.
 */
export function confirmCompletion(task: TaskResponse): Promise<boolean> {
  if (task.completedAt || !isMultiDay(task) || isOverdue(task) || localStorage.getItem(SKIP_KEY) === '1') {
    return Promise.resolve(true);
  }
  pending?.answer(false);
  return new Promise(resolve => {
    setPending({
      task,
      answer: (confirmed, dontAskAgain = false) => {
        if (confirmed && dontAskAgain) localStorage.setItem(SKIP_KEY, '1');
        setPending(null);
        resolve(confirmed);
      },
    });
  });
}
