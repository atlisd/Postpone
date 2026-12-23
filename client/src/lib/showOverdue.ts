import { useCallback, useSyncExternalStore } from 'react';

/** Smart lists with a show/hide overdue toggle. Today always shows overdue tasks. */
export type OverdueToggleList = 'tomorrow' | 'next7days' | 'all' | 'assigned-to-me' | 'priority';

const DEFAULTS: Record<OverdueToggleList, boolean> = {
  tomorrow: false,
  next7days: false,
  all: true,
  'assigned-to-me': true,
  priority: true,
};

const storageKey = (list: OverdueToggleList) => `smartlist-show-overdue:${list}`;
const listeners = new Set<() => void>();

export function hasOverdueToggle(list: string): list is OverdueToggleList {
  return Object.hasOwn(DEFAULTS, list);
}

export function getShowOverdue(list: OverdueToggleList): boolean {
  const saved = localStorage.getItem(storageKey(list));
  return saved === null ? DEFAULTS[list] : saved === '1';
}

export function setShowOverdue(list: OverdueToggleList, show: boolean) {
  localStorage.setItem(storageKey(list), show ? '1' : '0');
  listeners.forEach(notify => notify());
}

/** Notifies when any list's preference changes, so list views and sidebar counts stay in step. */
export function subscribeShowOverdue(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Current preference for a list; always true for lists without a toggle (Today). */
export function useShowOverdue(list: string): boolean {
  const getSnapshot = useCallback(() => !hasOverdueToggle(list) || getShowOverdue(list), [list]);
  return useSyncExternalStore(subscribeShowOverdue, getSnapshot);
}
