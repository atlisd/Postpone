import { useState, useEffect, useCallback, useRef } from 'react';
import { getSmartList, createTask, completeTask, uncompleteTask, completeOccurrence, uncompleteOccurrence, moveTaskToDate, rescheduleOccurrence, splitSeriesFrom } from '../../api/tasks';
import { listProjects } from '../../api/projects';
import { updateProfile } from '../../api/auth';
import type { AllTasksGroupBy, TaskResponse } from '../../types/api';
import { TaskItem } from '../tasks/TaskItem';
import { TaskDetailPanel } from '../tasks/TaskDetailPanel';
import { AddTaskInput } from '../tasks/AddTaskInput';
import { OccurrenceRescheduleModal } from '../calendar/OccurrenceRescheduleModal';
import { TaskDragGhost } from './TaskDragGhost';
import { useDateGroupDrag } from './useDateGroupDrag';
import { groupByDate, withLocalDate } from '../../lib/dates';
import { format, addDays, parseISO } from 'date-fns';
import { useAuth } from '../../contexts/AuthContext';
import { useLocale } from '../../contexts/LocaleContext';
import { useSignalR } from '../../hooks/useSignalR';
import { TaskListSkeleton } from '../shared/TaskListSkeleton';
import { toast } from 'sonner';
import { hasOverdueToggle, setShowOverdue, useShowOverdue } from '../../lib/showOverdue';
import { PRIORITIES, getPriority } from '../../lib/priorities';
import { ChevronDown, ChevronRight, Check, Flag, Layers } from 'lucide-react';

type SmartListType = 'today' | 'tomorrow' | 'next7days' | 'all' | 'assigned-to-me' | 'priority';

const GROUP_BY_OPTIONS: { value: AllTasksGroupBy; label: string }[] = [
  { value: 'project', label: 'Project' },
  { value: 'date', label: 'Date' },
  { value: 'priority', label: 'Priority' },
  { value: 'none', label: 'None' },
];

/** Earliest due date first, undated last, then highest priority. */
const byDueDate = (a: TaskResponse, b: TaskResponse) => {
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate < b.dueDate ? -1 : 1;
  }
  return b.priority - a.priority;
};

/** Identifies a row: occurrences of a recurring task share the task's id. Matches TaskItem's drag id. */
const rowId = (task: TaskResponse) => `${task.id}_${task.occurrenceDate ?? 'single'}`;

const SHOW_EMPTY_DATES_KEY = 'smartlist-show-empty-dates';

const COLLAPSED_GROUPS_KEY = 'smartlist-collapsed-groups';

/** Collapsed group names, keyed by list and grouping. */
type CollapsedGroups = Record<string, string[]>;

const loadCollapsedGroups = (): CollapsedGroups => {
  try {
    return JSON.parse(localStorage.getItem(COLLAPSED_GROUPS_KEY) ?? '{}') as CollapsedGroups;
  } catch {
    return {};
  }
};

interface SmartListViewProps {
  type: SmartListType;
  title: string;
}

export function SmartListView({ type, title }: SmartListViewProps) {
  const { locale } = useLocale();
  const { user, refreshUser } = useAuth();
  const [tasks, setTasks] = useState<TaskResponse[]>([]);
  const [inboxProjectId, setInboxProjectId] = useState<string | null>(null);
  const [selectedTask, setSelectedTask] = useState<TaskResponse | null>(null);
  const selectedTaskRef = useRef(selectedTask);
  selectedTaskRef.current = selectedTask;
  const [loading, setLoading] = useState(true);
  const fetchVersionRef = useRef(0);
  const showOverdue = useShowOverdue(type);
  const [pendingReschedule, setPendingReschedule] = useState<{ task: TaskResponse; newDate: string } | null>(null);
  const [emptyDatesPref, setEmptyDatesPref] = useState(() => localStorage.getItem(SHOW_EMPTY_DATES_KEY) === '1');
  const showEmptyDates = type === 'next7days' && emptyDatesPref;
  const [showGroupByMenu, setShowGroupByMenu] = useState(false);
  // Only All Tasks offers a choice of grouping; the other lists have a fixed one.
  const [groupBy, setGroupBy] = useState<AllTasksGroupBy>(user?.allTasksGroupBy ?? 'project');
  const [collapsedGroups, setCollapsedGroups] = useState(loadCollapsedGroups);
  const [showPriorityFilter, setShowPriorityFilter] = useState(false);
  const [selectedPriorities, setSelectedPriorities] = useState<Set<number>>(() => {
    if (type !== 'priority') return new Set();
    try {
      const saved = localStorage.getItem('smartlist-priority-filter');
      if (saved) return new Set(JSON.parse(saved) as number[]);
    } catch { /* ignore */ }
    return new Set();
  });

  const fetchData = useCallback(async () => {
    const version = ++fetchVersionRef.current;
    try {
      const data = await getSmartList(type);
      if (fetchVersionRef.current !== version) return;
      setTasks(data);
      if (selectedTaskRef.current) {
        const sel = selectedTaskRef.current;
        const updated = data.find(t => t.id === sel.id && t.occurrenceDate === sel.occurrenceDate);
        if (updated) {
          setSelectedTask(updated);
        } else {
          // Recurrence may have been added or removed, shifting occurrenceDate;
          // keep the dialog open on the nearest matching task by id.
          const anyMatch = data.find(t => t.id === sel.id);
          setSelectedTask(anyMatch ?? null);
        }
      }
    } catch {
      toast.error('Failed to load tasks');
    } finally {
      setLoading(false);
    }
  }, [type]);

  useSignalR(fetchData);

  useEffect(() => {
    listProjects()
      .then(projects => {
        const inbox = projects.find(p => p.isInbox);
        if (inbox) setInboxProjectId(inbox.id);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setSelectedTask(null);
  }, [type]);

  // getSmartList reads the saved overdue preference itself, so a toggle just needs a refetch.
  useEffect(() => {
    fetchData();
  }, [fetchData, showOverdue]);

  const handleAdd = async (title: string, dueDate?: string, dueDateTime?: string, tagIds?: string[]) => {
    if (!inboxProjectId) return;
    try {
      let resolvedDueDate = dueDate;
      let resolvedDueDateTime = dueDateTime;
      if (!resolvedDueDate) {
        if (type === 'today' || type === 'next7days') resolvedDueDate = format(new Date(), 'yyyy-MM-dd');
        else if (type === 'tomorrow') resolvedDueDate = format(addDays(new Date(), 1), 'yyyy-MM-dd');
        // When only a time was parsed (no explicit date), rebase dueDateTime onto the
        // smart-list date instead of the default "today" that parseNaturalDate used.
        if (resolvedDueDateTime && resolvedDueDate) {
          resolvedDueDateTime = withLocalDate(resolvedDueDateTime, resolvedDueDate);
        }
      }
      await createTask(inboxProjectId, { title, dueDate: resolvedDueDate, dueDateTime: resolvedDueDateTime, tagIds });
      await fetchData();
    } catch {
      toast.error('Failed to create task');
    }
  };

  const handleToggleComplete = async (task: TaskResponse) => {
    try {
      if (task.occurrenceDate) {
        // Virtual recurring instance
        if (task.completedAt) {
          await uncompleteOccurrence(task.id, task.occurrenceDate);
        } else {
          await completeOccurrence(task.id, task.occurrenceDate);
          toast('Task completed', {
            duration: 5000,
            action: {
              label: 'Undo',
              onClick: async () => {
                await uncompleteOccurrence(task.id, task.occurrenceDate!);
                await fetchData();
              },
            },
          });
        }
      } else {
        if (task.completedAt) {
          await uncompleteTask(task.id);
        } else {
          await completeTask(task.id);
          toast('Task completed', {
            duration: 5000,
            action: {
              label: 'Undo',
              onClick: async () => {
                await uncompleteTask(task.id);
                await fetchData();
              },
            },
          });
        }
      }
      await fetchData();
    } catch {
      toast.error('Failed to update task');
    }
  };

  const reschedule = async (move: () => Promise<unknown>) => {
    setPendingReschedule(null);
    try {
      await move();
      await fetchData();
    } catch {
      toast.error('Failed to reschedule task');
    }
  };

  const canDropOnDate = type === 'next7days';
  const { draggedId, overDate } = useDateGroupDrag(canDropOnDate, (dragId, newDate) => {
    const task = tasks.find(t => rowId(t) === dragId);
    if (!task || task.dueDate === newDate) return;
    // Recurring occurrence: ask whether to move only this one or the following ones too
    if (task.occurrenceDate) setPendingReschedule({ task, newDate });
    else reschedule(() => moveTaskToDate(task, newDate));
  });
  const draggedTask = draggedId ? tasks.find(t => rowId(t) === draggedId) : undefined;

  const changeGroupBy = async (value: AllTasksGroupBy) => {
    const previous = groupBy;
    setShowGroupByMenu(false);
    setGroupBy(value);
    try {
      // appName is always overwritten by the API, so send the saved value along.
      await updateProfile({ allTasksGroupBy: value, appName: user?.appName ?? null });
      await refreshUser();
    } catch {
      setGroupBy(previous);
      toast.error('Failed to save grouping');
    }
  };

  const toggleEmptyDates = () => {
    localStorage.setItem(SHOW_EMPTY_DATES_KEY, emptyDatesPref ? '0' : '1');
    setEmptyDatesPref(!emptyDatesPref);
  };

  const collapseScope = type === 'all' ? `all:${groupBy}` : type;
  const isCollapsed = (groupName: string) => !!collapsedGroups[collapseScope]?.includes(groupName);

  const toggleGroup = (groupName: string) => {
    const current = collapsedGroups[collapseScope] ?? [];
    const next = {
      ...collapsedGroups,
      [collapseScope]: current.includes(groupName) ? current.filter(n => n !== groupName) : [...current, groupName],
    };
    localStorage.setItem(COLLAPSED_GROUPS_KEY, JSON.stringify(next));
    setCollapsedGroups(next);
  };

  const togglePriorityFilter = (value: number) => {
    setSelectedPriorities(prev => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value); else next.add(value);
      localStorage.setItem('smartlist-priority-filter', JSON.stringify([...next]));
      return next;
    });
  };

  const clearPriorityFilter = () => {
    setSelectedPriorities(new Set());
    localStorage.removeItem('smartlist-priority-filter');
  };

  const displayedTasks = type === 'priority' && selectedPriorities.size > 0
    ? tasks.filter(t => selectedPriorities.has(t.priority))
    : tasks;

  // Every date Next 7 Days covers (today through a week from today), by group name
  const allDates = new Map<string, string>();
  if (showEmptyDates) {
    for (let i = 0; i <= 7; i++) {
      const date = format(addDays(new Date(), i), 'yyyy-MM-dd');
      allDates.set(groupByDate(date, locale), date);
    }
  }

  // Group tasks for next7days by date, for all by the chosen grouping, for priority by priority level
  const groupTasks = (): Map<string, TaskResponse[]> => {
    const groups = new Map<string, TaskResponse[]>();
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const isOverdue = (task: TaskResponse) => !!task.dueDate && parseISO(task.dueDate) < todayStart;

    if (type === 'next7days' || (type === 'all' && groupBy === 'date')) {
      // The API returns All Tasks in project order
      const ordered = type === 'all' ? [...displayedTasks].sort(byDueDate) : displayedTasks;
      for (const task of ordered) {
        const key = isOverdue(task) ? 'Overdue' : task.dueDate ? groupByDate(task.dueDate, locale) : 'No date';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(task);
      }
      if (showEmptyDates) {
        const names = new Set([...(groups.has('Overdue') ? ['Overdue'] : []), ...allDates.keys(), ...groups.keys()]);
        return new Map([...names].map(name => [name, groups.get(name) ?? []]));
      }
    } else if (type === 'all' && groupBy === 'priority') {
      const ordered = [...displayedTasks].sort(byDueDate);
      for (const pv of [3, 2, 1, 0]) {
        const matching = ordered.filter(t => t.priority === pv);
        if (matching.length > 0) groups.set(pv === 0 ? 'No priority' : getPriority(pv).label, matching);
      }
    } else if (type === 'all' && groupBy === 'none') {
      groups.set('', [...displayedTasks].sort(byDueDate));
    } else if (type === 'all') {
      for (const task of displayedTasks) {
        const key = task.projectName;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(task);
      }
    } else if (type === 'priority') {
      // Insert groups in High→Medium→Low→None order so they always appear in that order
      const priorityOrder = [3, 2, 1];
      for (const pv of priorityOrder) {
        const label = getPriority(pv).label;
        const matching = displayedTasks.filter(t => t.priority === pv);
        if (matching.length > 0) groups.set(label, matching);
      }
    } else if (type === 'today' || type === 'tomorrow') {
      const overdue = displayedTasks.filter(isOverdue);
      const upcoming = displayedTasks.filter(t => !isOverdue(t));
      if (overdue.length) groups.set('Overdue', overdue);
      // Tomorrow only needs its own header to separate it from an Overdue group
      if (upcoming.length) groups.set(type === 'today' ? 'Today' : overdue.length ? 'Tomorrow' : '', upcoming);
    } else {
      groups.set('', displayedTasks);
    }

    return groups;
  };

  const groups = groupTasks();
  // Some locales (is, da, fr, ...) write weekday names in lowercase
  const isDateGrouped = type === 'next7days' || (type === 'all' && groupBy === 'date');
  const showProject = type !== 'all' || groupBy !== 'project'; // redundant under project headers

  return (
    <div className="flex h-full">
      <div className="flex-1 flex flex-col min-w-0">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">{title}</h2>
              <p className="text-sm text-gray-500 mt-0.5">{displayedTasks.length} task{displayedTasks.length !== 1 ? 's' : ''}</p>
            </div>
            <div className="flex items-center gap-4 shrink-0 mt-1">
              {hasOverdueToggle(type) && (
                <button
                  onClick={() => setShowOverdue(type, !showOverdue)}
                  className="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300"
                >
                  {showOverdue ? 'Hide overdue' : 'Show overdue'}
                </button>
              )}
              {type === 'next7days' && (
                <button
                  onClick={toggleEmptyDates}
                  className="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300"
                >
                  {showEmptyDates ? 'Hide empty dates' : 'Show empty dates'}
                </button>
              )}
              {type === 'all' && (
                <div className="relative">
                  <button
                    onClick={() => setShowGroupByMenu(v => !v)}
                    aria-haspopup="menu"
                    aria-expanded={showGroupByMenu}
                    className="flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-md border transition-colors font-medium border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800"
                  >
                    <Layers size={14} />
                    Group by: {GROUP_BY_OPTIONS.find(o => o.value === groupBy)!.label}
                    <ChevronDown size={14} className="text-gray-400" />
                  </button>
                  {showGroupByMenu && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setShowGroupByMenu(false)} />
                      <div role="menu" className="absolute right-0 top-full mt-1 z-20 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg py-1 min-w-[160px]">
                        {GROUP_BY_OPTIONS.map(o => (
                          <button
                            key={o.value}
                            role="menuitemradio"
                            aria-checked={groupBy === o.value}
                            onClick={() => changeGroupBy(o.value)}
                            className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between gap-4 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors ${
                              groupBy === o.value
                                ? 'text-blue-600 dark:text-blue-400 font-medium'
                                : 'text-gray-700 dark:text-gray-300'
                            }`}
                          >
                            {o.label}
                            {groupBy === o.value && <Check size={14} />}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
              {type === 'priority' && (
                <div className="relative">
                  <button
                    onClick={() => setShowPriorityFilter(v => !v)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 text-sm rounded-md border transition-colors font-medium ${
                      selectedPriorities.size > 0
                        ? 'border-blue-400 dark:border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-900/20 hover:bg-blue-100 dark:hover:bg-blue-900/30'
                        : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800'
                    }`}
                  >
                    <Flag size={14} />
                    {selectedPriorities.size === 0
                      ? 'All priorities'
                      : selectedPriorities.size === 1
                        ? (PRIORITIES.find(p => selectedPriorities.has(p.value))?.label ?? '1 priority')
                        : `${selectedPriorities.size} priorities`}
                    <ChevronDown size={14} className="text-gray-400" />
                  </button>
                  {showPriorityFilter && (
                    <>
                      <div className="fixed inset-0 z-10" onClick={() => setShowPriorityFilter(false)} />
                      <div className="absolute right-0 top-full mt-1 z-20 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg py-1 min-w-[160px]">
                        <button
                          onClick={clearPriorityFilter}
                          className={`w-full text-left px-4 py-2 text-sm flex items-center justify-between gap-4 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors ${
                            selectedPriorities.size === 0
                              ? 'text-blue-600 dark:text-blue-400 font-medium'
                              : 'text-gray-700 dark:text-gray-300'
                          }`}
                        >
                          All priorities
                          {selectedPriorities.size === 0 && <Check size={14} />}
                        </button>
                        <div className="border-t border-gray-100 dark:border-gray-700 my-1" />
                        {[...PRIORITIES].filter(p => p.value > 0).reverse().map(p => {
                          const isSelected = selectedPriorities.has(p.value);
                          return (
                            <button
                              key={p.value}
                              onClick={() => togglePriorityFilter(p.value)}
                              className="w-full text-left px-4 py-2 text-sm flex items-center gap-2 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors text-gray-700 dark:text-gray-300"
                            >
                              <Flag size={14} className={p.color} />
                              <span className="flex-1">{p.label}</span>
                              {isSelected && <Check size={14} className="text-blue-600 dark:text-blue-400 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {inboxProjectId && <AddTaskInput onAdd={handleAdd} />}

        <div className="flex-1 overflow-y-auto">
          {loading && displayedTasks.length === 0 ? (
            <TaskListSkeleton />
          ) : displayedTasks.length === 0 && !showEmptyDates ? (
            <div className="text-center py-12 text-gray-400 dark:text-gray-500">
              <p className="text-lg">No tasks</p>
              <p className="text-sm mt-1">Nothing to show here</p>
            </div>
          ) : (
            Array.from(groups.entries()).map(([groupName, groupTasks]) => {
              // Overdue spans several dates, so there is no single date to drop onto
              const dropDate = canDropOnDate && groupName !== 'Overdue' ? groupTasks[0]?.dueDate ?? allDates.get(groupName) : null;
              const isDropTarget = !!draggedTask && !!dropDate && dropDate === overDate && dropDate !== draggedTask.dueDate;
              return (
              <div
                key={groupName}
                data-date-group={dropDate ?? undefined}
                data-drop-target={isDropTarget || undefined}
                className={`not-first:mt-8 ${isDropTarget ? 'bg-blue-50 dark:bg-blue-900/20 outline-2 -outline-offset-2 outline-blue-400' : ''}`}
              >
                {groupTasks.length === 0 && groupName ? (
                  <h3 className="flex items-center justify-between gap-4 px-4 py-2.5 border-b border-gray-200 dark:border-gray-700 text-base font-semibold text-gray-400 dark:text-gray-500">
                    {/* Indented past where the other headers have their collapse arrow */}
                    <span className="min-w-0 break-words pl-6 first-letter:uppercase">{groupName}</span>
                    <span className="text-xs font-normal shrink-0">No tasks</span>
                  </h3>
                ) : groupName && (
                  <h3 className={`border-b text-base font-semibold ${groupName === 'Overdue' ? 'bg-red-50 dark:bg-red-900/20 border-red-200 dark:border-red-800 text-red-700 dark:text-red-400' : 'bg-blue-50 dark:bg-gray-800 border-blue-200 dark:border-gray-700 text-blue-700 dark:text-sky-300'}`}>
                    <button
                      type="button"
                      onClick={() => toggleGroup(groupName)}
                      aria-expanded={!isCollapsed(groupName)}
                      className="w-full flex items-center gap-2 px-4 py-2.5 text-left"
                    >
                      {isCollapsed(groupName)
                        ? <ChevronRight size={16} className="shrink-0" />
                        : <ChevronDown size={16} className="shrink-0" />}
                      <span className={`min-w-0 break-words ${isDateGrouped ? 'first-letter:uppercase' : ''}`}>{groupName}</span>
                      {isCollapsed(groupName) && (
                        <span aria-hidden="true" className="text-sm font-normal opacity-70">{groupTasks.length}</span>
                      )}
                    </button>
                  </h3>
                )}
                {!isCollapsed(groupName) && groupTasks.map((task) => (
                  <TaskItem
                    key={rowId(task)}
                    task={task}
                    onToggleComplete={handleToggleComplete}
                    onSelect={setSelectedTask}
                    isSelected={selectedTask?.id === task.id && selectedTask?.occurrenceDate === task.occurrenceDate}
                    showProject={showProject}
                  />
                ))}
              </div>
              );
            })
          )}
        </div>
      </div>

      {selectedTask && (
        <TaskDetailPanel
          task={selectedTask}
          onClose={() => setSelectedTask(null)}
          onUpdate={fetchData}
          onToggleComplete={handleToggleComplete}
        />
      )}

      {canDropOnDate && <TaskDragGhost task={draggedTask} />}

      <OccurrenceRescheduleModal
        pending={pendingReschedule}
        onCancel={() => setPendingReschedule(null)}
        onThisOnly={() => pendingReschedule && reschedule(() =>
          rescheduleOccurrence(pendingReschedule.task.id, pendingReschedule.task.occurrenceDate!, pendingReschedule.newDate))}
        onThisAndFollowing={() => pendingReschedule && reschedule(() =>
          splitSeriesFrom(pendingReschedule.task.id, pendingReschedule.task.occurrenceDate!, pendingReschedule.newDate))}
      />
    </div>
  );
}
