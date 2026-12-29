export const PRIORITIES = [
  { value: 0, label: 'None', color: 'text-gray-400', bg: '' },
  { value: 1, label: 'Low', color: 'text-priority-low', bg: 'bg-blue-50 dark:bg-gray-800' },
  { value: 2, label: 'Medium', color: 'text-priority-medium', bg: 'bg-yellow-50 dark:bg-yellow-900/20' },
  { value: 3, label: 'High', color: 'text-priority-high', bg: 'bg-red-50 dark:bg-red-900/20' },
] as const;

export function getPriority(value: number) {
  return PRIORITIES[value] ?? PRIORITIES[0];
}

export function priorityFlag(value: number): string {
  if (value === 0) return '';
  if (value === 1) return '!';
  if (value === 2) return '!!';
  return '!!!';
}
