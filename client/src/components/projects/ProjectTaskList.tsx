import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router';
import { listTasks, createTask, completeTask, uncompleteTask, completeOccurrence, uncompleteOccurrence, reorderTasks } from '../../api/tasks';
import { useDndMonitor, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { getProject } from '../../api/projects';
import type { TaskResponse, ProjectResponse } from '../../types/api';
import { TaskItem } from '../tasks/TaskItem';
import { completedMessage } from '../../lib/multiDay';
import { TaskDetailPanel } from '../tasks/TaskDetailPanel';
import { AddTaskInput } from '../tasks/AddTaskInput';
import { useSignalR } from '../../hooks/useSignalR';
import { TaskListSkeleton } from '../shared/TaskListSkeleton';
import { HTTPError } from 'ky';
import { toast } from 'sonner';
import { confirmCompletion } from '../../lib/confirmCompletion';
import { format } from 'date-fns';
import { getPriority } from '../../lib/priorities';

const groupByPriorityKey = (projectId: string) => `postpone:groupByPriority:${projectId}`;

export function ProjectTaskList() {
  const { id: projectId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [project, setProject] = useState<ProjectResponse | null>(null);
  const [tasks, setTasks] = useState<TaskResponse[]>([]);
  const [selectedTask, setSelectedTask] = useState<TaskResponse | null>(null);
  const selectedTaskRef = useRef(selectedTask);
  selectedTaskRef.current = selectedTask;
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const [showCompleted, setShowCompleted] = useState(false);
  const [, setGroupPrefVersion] = useState(0);
  const groupByPriority = !!projectId && localStorage.getItem(groupByPriorityKey(projectId)) === '1';
  const [loading, setLoading] = useState(true);
  const fetchVersionRef = useRef(0);

  const fetchData = useCallback(async () => {
    if (!projectId) return;
    const version = ++fetchVersionRef.current;
    try {
      const [p, t] = await Promise.all([
        getProject(projectId),
        listTasks(projectId, showCompleted),
      ]);
      if (fetchVersionRef.current !== version) return;
      setProject(p);
      setTasks(t);

      // Refresh selected task if still open
      if (selectedTaskRef.current) {
        const updated = t.find(task =>
          task.id === selectedTaskRef.current!.id
          && task.occurrenceDate === selectedTaskRef.current!.occurrenceDate
        );
        if (updated) {
          setSelectedTask(updated);
        } else {
          // Recurrence may have been added or removed, shifting occurrenceDate;
          // keep the dialog open on the nearest matching task by id.
          const anyMatch = t.find(task => task.id === selectedTaskRef.current!.id);
          setSelectedTask(anyMatch ?? null);
        }
      }
    } catch (error) {
      if (error instanceof HTTPError && error.response.status === 404) {
        navigate('/app/today', { replace: true });
        return;
      }
      toast.error('Failed to load tasks');
    } finally {
      setLoading(false);
    }
  }, [projectId, showCompleted]);

  useSignalR(fetchData);

  const handleDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    if (active.data.current?.type !== 'task-item') return;
    if (over.data.current?.type !== 'task-item') return;

    const itemId = (t: TaskResponse) => `${t.id}_${t.occurrenceDate ?? 'single'}`;
    const oldIndex = tasksRef.current.findIndex(t => itemId(t) === active.id);
    const newIndex = tasksRef.current.findIndex(t => itemId(t) === over.id);
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;

    const reordered = arrayMove(tasksRef.current, oldIndex, newIndex);
    fetchVersionRef.current++;
    setTasks(reordered);

    reorderTasks(projectId!, reordered.map(t => t.id)).catch(() => {
      toast.error('Failed to save order');
      fetchData();
    });
  }, [projectId, fetchData]);

  useDndMonitor({ onDragEnd: handleDragEnd });

  const toggleGroupByPriority = () => {
    if (!projectId) return;
    if (groupByPriority) localStorage.removeItem(groupByPriorityKey(projectId));
    else localStorage.setItem(groupByPriorityKey(projectId), '1');
    setGroupPrefVersion(v => v + 1);
  };

  // High → Medium → Low → No priority (bottom). Manual order is preserved within each group.
  const groups: { key: string; label: string; tasks: TaskResponse[] }[] = groupByPriority
    ? [3, 2, 1, 0]
        .map(pv => ({
          key: String(pv),
          label: pv === 0 ? 'No priority' : getPriority(pv).label,
          tasks: tasks.filter(t => (pv === 0 ? !(t.priority > 0 && t.priority <= 3) : t.priority === pv)),
        }))
        .filter(g => g.tasks.length > 0)
    : [{ key: 'all', label: '', tasks }];
  const displayedTasks = groups.flatMap(g => g.tasks);

  useEffect(() => {
    setSelectedTask(null);
    fetchData();
  }, [projectId, showCompleted]);

  useEffect(() => {
    const taskId = searchParams.get('task');
    if (!taskId || tasks.length === 0) return;
    const occurrence = searchParams.get('occurrence');
    const match = tasks.find(t =>
      t.id === taskId && (occurrence ? t.occurrenceDate === occurrence : true)
    );
    if (match) setSelectedTask(match);
  }, [tasks, searchParams]);

  const handleAdd = async (title: string, dueDate?: string, dueDateTime?: string, tagIds?: string[]) => {
    if (!projectId) return;
    try {
      // Time-only input (no explicit date) resolves dueDate to today, matching
      // the date parser's own default when no smart-list context overrides it.
      const resolvedDueDate = !dueDate && dueDateTime ? format(new Date(), 'yyyy-MM-dd') : dueDate;
      await createTask(projectId, { title, dueDate: resolvedDueDate, dueDateTime, tagIds });
      await fetchData();
    } catch {
      toast.error('Failed to create task');
    }
  };

  const handleToggleComplete = async (task: TaskResponse) => {
    if (!await confirmCompletion(task)) return;
    try {
      if (task.occurrenceDate) {
        if (task.completedAt) {
          await uncompleteOccurrence(task.id, task.occurrenceDate);
        } else {
          await completeOccurrence(task.id, task.occurrenceDate);
          toast(completedMessage(task), {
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
          toast(completedMessage(task), {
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

  return (
    <div className="flex h-full">
      <div className="flex-1 flex flex-col min-w-0">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-3 h-3 rounded-full" style={{ backgroundColor: project?.color }} />
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">{project?.name}</h2>
            </div>
            <div className="flex items-center gap-4">
              <button
                onClick={toggleGroupByPriority}
                className={`text-xs ${groupByPriority ? 'text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300' : 'text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300'}`}
              >
                {groupByPriority ? 'Ungroup' : 'Group by priority'}
              </button>
              <button
                onClick={() => setShowCompleted(!showCompleted)}
                className="text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300"
              >
                {showCompleted ? 'Hide completed' : 'Show completed'}
              </button>
            </div>
          </div>
        </div>

        {/* Add task */}
        <AddTaskInput onAdd={handleAdd} />

        {/* Task list */}
        <div className="flex-1 overflow-y-auto">
          {loading && tasks.length === 0 ? (
            <TaskListSkeleton />
          ) : tasks.length === 0 ? (
            <div className="text-center py-12 text-gray-400 dark:text-gray-500">
              <p className="text-lg">No tasks yet</p>
              <p className="text-sm mt-1">Add your first task above</p>
            </div>
          ) : (
            <SortableContext
              items={displayedTasks.map(t => `${t.id}_${t.occurrenceDate ?? 'single'}`)}
              strategy={verticalListSortingStrategy}
            >
              {groups.map(group => (
                <div key={group.key}>
                  {group.label && (
                    <div className="px-4 py-2 border-b bg-gray-50 dark:bg-gray-800/50 border-gray-100 dark:border-gray-800 flex items-center gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        {group.label}
                      </span>
                      <span className="text-xs text-gray-400 dark:text-gray-500">{group.tasks.length}</span>
                    </div>
                  )}
                  {group.tasks.map(task => (
                    <TaskItem
                      key={`${task.id}_${task.occurrenceDate ?? 'single'}`}
                      task={task}
                      onToggleComplete={handleToggleComplete}
                      onSelect={setSelectedTask}
                      isSelected={selectedTask?.id === task.id && selectedTask?.occurrenceDate === task.occurrenceDate}
                    />
                  ))}
                </div>
              ))}
            </SortableContext>
          )}
        </div>
      </div>

      {/* Detail panel */}
      {selectedTask && (
        <TaskDetailPanel
          task={selectedTask}
          onClose={() => setSelectedTask(null)}
          onUpdate={fetchData}
          onToggleComplete={handleToggleComplete}
        />
      )}
    </div>
  );
}
