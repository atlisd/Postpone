import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { Search, X } from 'lucide-react';
import { toast } from 'sonner';
import { confirmCompletion } from '../../lib/confirmCompletion';
import { searchTasks, completeTask, uncompleteTask, completeOccurrence, uncompleteOccurrence } from '../../api/tasks';
import type { TaskResponse } from '../../types/api';
import { TaskItem } from '../tasks/TaskItem';
import { completedMessage } from '../../lib/multiDay';
import { TaskDetailPanel } from '../tasks/TaskDetailPanel';
import { useSignalR } from '../../hooks/useSignalR';
import { TaskListSkeleton } from '../shared/TaskListSkeleton';

const MIN_LENGTH = 2;
const DEBOUNCE_MS = 200;

const complete = (task: TaskResponse) =>
  task.occurrenceDate ? completeOccurrence(task.id, task.occurrenceDate) : completeTask(task.id);
const uncomplete = (task: TaskResponse) =>
  task.occurrenceDate ? uncompleteOccurrence(task.id, task.occurrenceDate) : uncompleteTask(task.id);

export function SearchView() {
  // The settled query lives in the URL, so a reload or the back button restores the search
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const [input, setInput] = useState(query);
  const inputRef = useRef<HTMLInputElement>(null);
  /** null until the first results arrive */
  const [tasks, setTasks] = useState<TaskResponse[] | null>(null);
  const [showCompleted, setShowCompleted] = useState(false);
  const [selectedTask, setSelectedTask] = useState<TaskResponse | null>(null);
  const selectedTaskRef = useRef(selectedTask);
  selectedTaskRef.current = selectedTask;
  const fetchVersionRef = useRef(0);

  const canSearch = query.length >= MIN_LENGTH;

  useEffect(() => {
    const next = input.trim();
    if (next === query) return;
    const timer = setTimeout(() => setSearchParams(next ? { q: next } : {}, { replace: true }), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input, query, setSearchParams]);

  const fetchData = useCallback(async () => {
    const version = ++fetchVersionRef.current;
    if (!canSearch) {
      setTasks(null);
      return;
    }
    try {
      const data = await searchTasks(query, showCompleted, selectedTaskRef.current);
      if (fetchVersionRef.current !== version) return;
      setTasks(data);
      const sel = selectedTaskRef.current;
      if (sel) {
        // Fall back to the id alone: adding or removing recurrence changes occurrenceDate
        setSelectedTask(data.find(t => t.id === sel.id && t.occurrenceDate === sel.occurrenceDate)
          ?? data.find(t => t.id === sel.id)
          ?? null);
      }
    } catch {
      if (fetchVersionRef.current !== version) return;
      setTasks(prev => prev ?? []);
      toast.error('Failed to search tasks');
    }
  }, [query, canSearch, showCompleted]);

  useSignalR(fetchData);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const changeInput = (value: string) => {
    setInput(value);
    setSelectedTask(null);
  };

  const handleToggleComplete = async (task: TaskResponse) => {
    if (!await confirmCompletion(task)) return;
    try {
      if (task.completedAt) {
        await uncomplete(task);
      } else {
        await complete(task);
        toast(completedMessage(task), {
          duration: 5000,
          action: {
            label: 'Undo',
            onClick: async () => {
              try {
                await uncomplete(task);
                await fetchData();
              } catch {
                toast.error('Failed to update task');
              }
            },
          },
        });
      }
      await fetchData();
    } catch {
      toast.error('Failed to update task');
    }
  };

  return (
    <div className="flex h-full">
      <div className="flex-1 flex flex-col min-w-0">
        <div className="px-6 py-4 border-b border-gray-200 dark:border-gray-700">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-gray-900 dark:text-white">Search</h2>
              <p className="text-sm text-gray-500 mt-0.5" aria-live="polite">
                {canSearch && tasks ? `${tasks.length} task${tasks.length !== 1 ? 's' : ''}` : 'All projects'}
              </p>
            </div>
            <button
              onClick={() => setShowCompleted(v => !v)}
              className="shrink-0 mt-1 text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-300"
            >
              {showCompleted ? 'Hide completed' : 'Show completed'}
            </button>
          </div>
          <div className="relative mt-3">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
            <input
              ref={inputRef}
              autoFocus
              type="text"
              value={input}
              onChange={e => changeInput(e.target.value)}
              maxLength={200}
              autoComplete="off"
              aria-label="Search tasks"
              placeholder="Search titles, descriptions, subtasks and tags"
              className="w-full pl-9 pr-9 py-2 text-base sm:text-sm rounded-md border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-gray-900 dark:text-white placeholder-gray-400 dark:placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {input && (
              <button
                onClick={() => { changeInput(''); inputRef.current?.focus(); }}
                title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 rounded"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {!canSearch ? (
            <div className="text-center py-12 text-gray-400 dark:text-gray-500">
              <p className="text-lg">Find a task</p>
              <p className="text-sm mt-1">Type at least {MIN_LENGTH} characters to search</p>
            </div>
          ) : !tasks ? (
            <TaskListSkeleton />
          ) : tasks.length === 0 ? (
            <div className="text-center py-12 text-gray-400 dark:text-gray-500">
              <p className="text-lg">No matching tasks</p>
              {!showCompleted && <p className="text-sm mt-1">Completed tasks are hidden</p>}
            </div>
          ) : (
            tasks.map(task => (
              <TaskItem
                key={`${task.id}_${task.occurrenceDate ?? 'single'}`}
                task={task}
                onToggleComplete={handleToggleComplete}
                onSelect={setSelectedTask}
                isSelected={selectedTask?.id === task.id && selectedTask?.occurrenceDate === task.occurrenceDate}
                showProject
              />
            ))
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
    </div>
  );
}
