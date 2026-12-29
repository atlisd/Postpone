import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns';
import type { TaskResponse } from '../types/api';

// A multi-day task is one task with one completion. Its days exist only as rows in the lists.

type Dates = Pick<TaskResponse, 'dueDate' | 'endDate'>;

const toKey = (date: Date) => format(date, 'yyyy-MM-dd');
const todayKey = () => toKey(new Date());

/** How many days the task spans; 1 unless it has a later end date. */
export function dayCount({ dueDate, endDate }: Dates): number {
  if (!dueDate || !endDate || endDate <= dueDate) return 1;
  return differenceInCalendarDays(parseISO(endDate), parseISO(dueDate)) + 1;
}

export const isMultiDay = (task: Dates) => dayCount(task) > 1;

/** The task's final day (yyyy-MM-dd), or null if it has no date. */
export const lastDay = (task: Dates) => (isMultiDay(task) ? task.endDate : task.dueDate);

/** A multi-day task only becomes overdue once its last day has passed. */
export function isOverdue(task: Dates): boolean {
  const last = lastDay(task);
  return !!last && last < todayKey();
}

/** The task's days (yyyy-MM-dd) that fall within from–to, both inclusive. */
export function daysWithin(task: Dates, from: string, to: string): string[] {
  if (!task.dueDate) return [];
  const start = task.dueDate > from ? task.dueDate : from;
  const last = lastDay(task)!;
  const end = last < to ? last : to;
  const days: string[] = [];
  for (let day = start; day <= end; day = toKey(addDays(parseISO(day), 1))) days.push(day);
  return days;
}

/** The day a row stands for: the given one, or today while the task is running. Null for the task as a whole. */
export function rowDay(task: TaskResponse, day?: string): string | null {
  if (!isMultiDay(task) || task.completedAt) return null;
  return day ?? daysWithin(task, todayKey(), todayKey())[0] ?? null;
}

/** "Day 2/3" for one day of the task, "3 days" for the task as a whole. */
export function dayLabel(task: Dates, day: string | null): string {
  const count = dayCount(task);
  return day ? `Day ${differenceInCalendarDays(parseISO(day), parseISO(task.dueDate!)) + 1}/${count}` : `${count} days`;
}

/** Start date that puts the given day of the task on `newDate`, moving the whole task along. */
export function startDateForMove(task: TaskResponse, day: string | undefined, newDate: string): string {
  if (!day || !task.dueDate) return newDate;
  return toKey(addDays(parseISO(newDate), -differenceInCalendarDays(parseISO(day), parseISO(task.dueDate))));
}

export function completedMessage(task: Dates): string {
  return isMultiDay(task) ? `Task completed (all ${dayCount(task)} days)` : 'Task completed';
}

/** One list row: a task, or a single day of a multi-day task. */
export interface TaskRow {
  task: TaskResponse;
  day?: string;
}

/**
 * Identifies a row: occurrences of a recurring task share the task's id, and the days of a multi-day
 * task share both. Also the row's drag id, whose first part must stay the task id (see AppShell).
 */
export const rowId = ({ task, day }: TaskRow) =>
  `${task.id}_${task.occurrenceDate ?? 'single'}${day ? `_${day}` : ''}`;
