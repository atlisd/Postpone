import { api } from './client';
import type { TaskResponse, ReminderResponse } from '../types/api';
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns';
import { withLocalDate } from '../lib/dates';
import { getShowOverdue, type OverdueToggleList } from '../lib/showOverdue';

export async function listTasks(projectId: string, includeCompleted = false): Promise<TaskResponse[]> {
  return api.get(`api/projects/${projectId}/tasks`, {
    searchParams: { includeCompleted: String(includeCompleted) },
  }).json<TaskResponse[]>();
}

export async function getTask(id: string): Promise<TaskResponse> {
  return api.get(`api/tasks/${id}`).json<TaskResponse>();
}

export async function createTask(projectId: string, data: {
  title: string;
  description?: string;
  priority?: number;
  dueDate?: string;
  endDate?: string;
  dueDateTime?: string;
  assignedToId?: string;
  tagIds?: string[];
}): Promise<TaskResponse> {
  return api.post(`api/projects/${projectId}/tasks`, { json: data }).json<TaskResponse>();
}

export async function updateTask(id: string, data: {
  title?: string;
  description?: string;
  priority?: number;
  dueDate?: string;
  clearDueDate?: boolean;
  endDate?: string;
  clearEndDate?: boolean;
  dueDateTime?: string;
  clearDueDateTime?: boolean;
  assignedToId?: string;
  clearAssignedTo?: boolean;
  hideFromCalendar?: boolean;
  skipNotification?: boolean;
}): Promise<TaskResponse> {
  return api.put(`api/tasks/${id}`, { json: data }).json<TaskResponse>();
}

export async function deleteTask(id: string): Promise<void> {
  await api.delete(`api/tasks/${id}`);
}

export async function completeTask(id: string): Promise<TaskResponse> {
  return api.post(`api/tasks/${id}/complete`).json<TaskResponse>();
}

export async function uncompleteTask(id: string): Promise<TaskResponse> {
  return api.post(`api/tasks/${id}/uncomplete`).json<TaskResponse>();
}

export async function moveTask(id: string, projectId: string): Promise<TaskResponse> {
  return api.put(`api/tasks/${id}/move`, { json: { projectId } }).json<TaskResponse>();
}

export async function updateTaskDueDate(id: string, dueDate: string | null): Promise<TaskResponse> {
  return api.put(`api/tasks/${id}/due-date`, { json: { dueDate } }).json<TaskResponse>();
}

/** Move a non-recurring task to another date, keeping its time of day and its duration. */
export async function moveTaskToDate(task: TaskResponse, newDate: string): Promise<TaskResponse> {
  return updateTask(task.id, {
    dueDate: newDate,
    dueDateTime: task.dueDateTime ? withLocalDate(task.dueDateTime, newDate) : undefined,
    endDate: task.endDate && task.dueDate
      ? format(addDays(parseISO(newDate), differenceInCalendarDays(parseISO(task.endDate), parseISO(task.dueDate))), 'yyyy-MM-dd')
      : undefined,
  });
}

export async function reorderTasks(projectId: string, orderedIds: string[]): Promise<void> {
  await api.post(`api/projects/${projectId}/tasks/reorder`, { json: { orderedIds } });
}

// Subtasks
export async function createSubtask(taskId: string, title: string): Promise<SubtaskResponse> {
  return api.post(`api/tasks/${taskId}/subtasks`, { json: { title } }).json<SubtaskResponse>();
}

export async function updateSubtask(id: string, data: { title?: string; isCompleted?: boolean }): Promise<SubtaskResponse> {
  return api.put(`api/subtasks/${id}`, { json: data }).json<SubtaskResponse>();
}

export async function deleteSubtask(id: string): Promise<void> {
  await api.delete(`api/subtasks/${id}`);
}

export async function toggleOccurrenceSubtask(taskId: string, occurrenceDate: string, subtaskId: string, isCompleted: boolean): Promise<void> {
  await api.put(`api/tasks/${taskId}/occurrences/${occurrenceDate}/subtasks/${subtaskId}`, { json: { isCompleted } });
}

export async function reorderSubtasks(taskId: string, items: { id: string; sortOrder: number }[]): Promise<void> {
  await api.put(`api/tasks/${taskId}/subtasks/reorder`, { json: { items } });
}

// Tags on tasks
export async function addTagToTask(taskId: string, tagId: string): Promise<void> {
  await api.post(`api/tasks/${taskId}/tags`, { json: { tagId } });
}

export async function removeTagFromTask(taskId: string, tagId: string): Promise<void> {
  await api.delete(`api/tasks/${taskId}/tags/${tagId}`);
}

// Recurrence
export async function setRecurrence(taskId: string, rrule: string): Promise<TaskResponse> {
  return api.put(`api/tasks/${taskId}/recurrence`, { json: { rrule } }).json<TaskResponse>();
}

export async function removeRecurrence(taskId: string): Promise<TaskResponse> {
  return api.delete(`api/tasks/${taskId}/recurrence`).json<TaskResponse>();
}

export async function updateSeriesTime(taskId: string, dueDateTime: string | null): Promise<TaskResponse> {
  return api.put(`api/tasks/${taskId}/series-time`, { json: { dueDateTime } }).json<TaskResponse>();
}

// Occurrence-specific operations (for recurring tasks)
export async function completeOccurrence(taskId: string, date: string): Promise<void> {
  await api.post(`api/tasks/${taskId}/occurrences/${date}/complete`);
}

export async function uncompleteOccurrence(taskId: string, date: string): Promise<void> {
  await api.post(`api/tasks/${taskId}/occurrences/${date}/uncomplete`);
}

export async function skipOccurrence(taskId: string, date: string): Promise<void> {
  await api.delete(`api/tasks/${taskId}/occurrences/${date}`);
}

export async function editOccurrence(taskId: string, date: string, data: {
  title?: string;
  description?: string;
  priority?: number;
  assignedToId?: string;
  clearAssignedTo?: boolean;
}): Promise<void> {
  await api.put(`api/tasks/${taskId}/occurrences/${date}`, { json: data });
}

export async function rescheduleOccurrence(taskId: string, date: string, newDate: string): Promise<void> {
  await api.put(`api/tasks/${taskId}/occurrences/${date}/due-date`, { json: { newDate } });
}

export async function splitSeriesFrom(
  taskId: string,
  fromDate: string,
  newDate: string,
): Promise<{ updatedTask: TaskResponse; newTask: TaskResponse }> {
  return api.post(`api/tasks/${taskId}/occurrences/${fromDate}/split-from`, { json: { newDate } })
    .json<{ updatedTask: TaskResponse; newTask: TaskResponse }>();
}

// Search
/** `keep` is the task open in the detail panel; it stays in the results even if an edit stops it matching. */
export async function searchTasks(
  query: string,
  includeCompleted = false,
  keep?: Pick<TaskResponse, 'id' | 'occurrenceDate'> | null,
): Promise<TaskResponse[]> {
  return api.get('api/tasks/search', {
    searchParams: {
      q: query,
      includeCompleted: String(includeCompleted),
      ...(keep && { keepTaskId: keep.id }),
      ...(keep?.occurrenceDate && { keepOccurrence: keep.occurrenceDate }),
    },
  }).json<TaskResponse[]>();
}

// Smart lists
/** `includeOverdue` defaults to the user's saved preference for the list; Today always includes overdue tasks. */
export async function getSmartList(
  name: 'today' | OverdueToggleList,
  includeOverdue = name === 'today' || getShowOverdue(name),
): Promise<TaskResponse[]> {
  return api.get(`api/smart-lists/${name}`, {
    searchParams: name === 'today' ? {} : { includeOverdue: String(includeOverdue) },
  }).json<TaskResponse[]>();
}

// Reminders
export async function addReminder(taskId: string, offsetMinutes: number): Promise<ReminderResponse> {
  return api.post(`api/tasks/${taskId}/reminders`, { json: { offsetMinutes } }).json<ReminderResponse>();
}

export async function deleteReminder(taskId: string, reminderId: string): Promise<void> {
  await api.delete(`api/tasks/${taskId}/reminders/${reminderId}`);
}

interface SubtaskResponse {
  id: string;
  title: string;
  isCompleted: boolean;
  sortOrder: number;
}
