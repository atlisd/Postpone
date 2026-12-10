import { useCallback, useRef, useState } from 'react';
import { Plus, CalendarDays, X, Hash } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { parseNaturalDate } from '../../lib/naturalDate';
import { formatDueDate } from '../../lib/dates';
import { useLocale } from '../../contexts/LocaleContext';
import { listTags, createTag } from '../../api/tags';
import type { TagFull } from '../../types/api';

interface AddTaskInputProps {
  onAdd: (title: string, dueDate?: string, dueDateTime?: string, tagIds?: string[]) => void;
}

interface HashQuery {
  start: number; // index of the '#'
  end: number;   // caret position
  query: string;
}

/** Finds a `#query` token ending at the caret. `#` must start the input or follow whitespace. */
function findHashQuery(value: string, caret: number): HashQuery | null {
  const before = value.slice(0, caret);
  const match = /(^|\s)#([^\s#]*)$/.exec(before);
  if (!match) return null;
  const start = caret - match[2].length - 1;
  return { start, end: caret, query: match[2] };
}

export function AddTaskInput({ onAdd }: AddTaskInputProps) {
  const { locale } = useLocale();
  const [title, setTitle] = useState('');
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const inputRef = useRef<HTMLInputElement>(null);
  const [allTags, setAllTags] = useState<TagFull[]>([]);
  const [selectedTags, setSelectedTags] = useState<TagFull[]>([]);
  const [hashQuery, setHashQuery] = useState<HashQuery | null>(null);
  const [highlight, setHighlight] = useState(0);

  const fetchTags = useCallback(async () => {
    try {
      setAllTags(await listTags());
    } catch {
      // Tag suggestions are optional; ignore failures.
    }
  }, []);

  const parsedResult = parseNaturalDate(title);
  const showChip = parsedResult !== null && !dismissed;

  const chipLabel = parsedResult
    ? parsedResult.dueDateTime
      ? `${formatDueDate(parsedResult.dueDate, locale)}, ${format(new Date(parsedResult.dueDateTime), 'p', { locale })}`
      : formatDueDate(parsedResult.dueDate, locale)
    : '';

  // Tag suggestions for the active `#query`
  const trimmedQuery = hashQuery?.query.trim() ?? '';
  const lowerQuery = trimmedQuery.toLowerCase();
  const suggestions = hashQuery
    ? allTags
        .filter(t => !selectedTags.some(s => s.id === t.id))
        .filter(t => t.name.toLowerCase().includes(lowerQuery))
        .sort((a, b) => {
          const aStarts = a.name.toLowerCase().startsWith(lowerQuery) ? 0 : 1;
          const bStarts = b.name.toLowerCase().startsWith(lowerQuery) ? 0 : 1;
          return aStarts - bStarts || a.name.localeCompare(b.name);
        })
        .slice(0, 8)
    : [];
  const canCreate =
    !!hashQuery && trimmedQuery.length > 0 && !allTags.some(t => t.name.toLowerCase() === lowerQuery);
  const optionCount = suggestions.length + (canCreate ? 1 : 0);
  const showSuggestions = focused && !!hashQuery && optionCount > 0;

  const updateHashQuery = (value: string, caret: number | null) => {
    const next = caret === null ? null : findHashQuery(value, caret);
    setHashQuery(next);
    if (next?.query !== hashQuery?.query) setHighlight(0);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setTitle(e.target.value);
    setDismissed(false);
    updateHashQuery(e.target.value, e.target.selectionStart);
  };

  const removeHashToken = (q: HashQuery) => {
    const before = title.slice(0, q.start);
    let after = title.slice(q.end);
    // Avoid leaving a double space where the token was.
    if (before.endsWith(' ') && after.startsWith(' ')) after = after.slice(1);
    const next = before + after;
    setTitle(next);
    setHashQuery(null);
    setHighlight(0);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(before.length, before.length);
    });
  };

  const selectTag = (tag: TagFull) => {
    if (!hashQuery) return;
    setSelectedTags(prev => (prev.some(t => t.id === tag.id) ? prev : [...prev, tag]));
    removeHashToken(hashQuery);
  };

  const createAndSelectTag = async () => {
    if (!hashQuery || !trimmedQuery) return;
    const q = hashQuery;
    try {
      const tag = await createTag({ name: trimmedQuery });
      setAllTags(prev => [...prev, tag]);
      setSelectedTags(prev => [...prev, tag]);
      removeHashToken(q);
    } catch {
      toast.error('Failed to create tag');
    }
  };

  const chooseOption = (index: number) => {
    if (index < suggestions.length) selectTag(suggestions[index]);
    else if (canCreate) createAndSelectTag();
  };

  const removeSelectedTag = (id: string) => {
    setSelectedTags(prev => prev.filter(t => t.id !== id));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (showSuggestions) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlight(h => (h + 1) % optionCount);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlight(h => (h - 1 + optionCount) % optionCount);
        return;
      }
      // With only the "Create tag" option (e.g. "Fix bug #12"), Enter still submits
      // the task; Tab or a click is needed to create the tag.
      if (e.key === 'Tab' || (e.key === 'Enter' && suggestions.length > 0)) {
        e.preventDefault();
        chooseOption(Math.min(highlight, optionCount - 1));
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setHashQuery(null);
        return;
      }
    }
    if (e.key === 'Backspace' && title === '' && selectedTags.length > 0) {
      e.preventDefault();
      setSelectedTags(prev => prev.slice(0, -1));
      return;
    }
    if (showChip && e.key === 'Escape') {
      e.preventDefault();
      setDismissed(true);
      return;
    }
    if (showChip && e.key === 'z' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setDismissed(true);
    }
  };

  // Caret moves without text changes (arrow keys, clicks) should re-evaluate the `#` token.
  const handleSelect = (e: React.SyntheticEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    updateHashQuery(el.value, el.selectionStart);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const tagIds = selectedTags.length > 0 ? selectedTags.map(t => t.id) : undefined;
    if (parsedResult && !dismissed) {
      const explicitDate = parsedResult.hasExplicitDate ? parsedResult.dueDate : undefined;
      onAdd(parsedResult.cleanTitle || title.trim(), explicitDate, parsedResult.dueDateTime, tagIds);
    } else {
      onAdd(title.trim(), undefined, undefined, tagIds);
    }
    setTitle('');
    setDismissed(false);
    setSelectedTags([]);
    setHashQuery(null);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className={`relative flex flex-col border-b transition-colors ${
        focused
          ? 'bg-blue-50/50 dark:bg-gray-800/50 border-blue-200 dark:border-gray-600'
          : 'border-gray-100 dark:border-gray-800 hover:bg-gray-50 dark:hover:bg-gray-800/30'
      }`}
    >
      <div className="flex items-center gap-3 px-4 py-3">
        <Plus size={18} className={focused ? 'text-blue-500' : 'text-gray-400'} />
        <input
          ref={inputRef}
          value={title}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onSelect={handleSelect}
          onFocus={() => {
            setFocused(true);
            fetchTags();
          }}
          onBlur={() => setFocused(false)}
          placeholder="Add a task... (# for tags)"
          role="combobox"
          aria-expanded={showSuggestions}
          aria-autocomplete="list"
          aria-controls="add-task-tag-suggestions"
          className="flex-1 text-sm bg-transparent text-gray-900 dark:text-white outline-none placeholder-gray-400"
        />
        {title.trim() && (
          <button
            type="submit"
            className="text-xs px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-md font-medium"
          >
            Add
          </button>
        )}
      </div>

      {showSuggestions && (
        <ul
          id="add-task-tag-suggestions"
          role="listbox"
          className="absolute left-10 top-full z-30 mt-1 w-64 max-h-72 overflow-y-auto rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 shadow-lg py-1"
        >
          {suggestions.map((tag, i) => (
            <li
              key={tag.id}
              role="option"
              aria-selected={i === highlight}
              // mousedown keeps focus in the input (no blur before selection)
              onMouseDown={e => {
                e.preventDefault();
                selectTag(tag);
              }}
              onMouseEnter={() => setHighlight(i)}
              className={`flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer text-gray-700 dark:text-gray-200 ${
                i === highlight ? 'bg-gray-100 dark:bg-gray-700' : ''
              }`}
            >
              <span className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: tag.color }} />
              <span className="flex-1 truncate">{tag.name}</span>
            </li>
          ))}
          {canCreate && (
            <li
              role="option"
              aria-selected={highlight === suggestions.length}
              onMouseDown={e => {
                e.preventDefault();
                createAndSelectTag();
              }}
              onMouseEnter={() => setHighlight(suggestions.length)}
              className={`flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer text-blue-600 dark:text-blue-400 ${
                highlight === suggestions.length ? 'bg-gray-100 dark:bg-gray-700' : ''
              }`}
            >
              <Plus size={12} className="flex-shrink-0" />
              <span className="truncate">Create tag "{trimmedQuery}"</span>
            </li>
          )}
        </ul>
      )}

      {(showChip || selectedTags.length > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2">
          {selectedTags.map(tag => (
            <span
              key={tag.id}
              className="inline-flex items-center gap-1 text-xs rounded-full px-2.5 py-1 font-medium"
              style={{ backgroundColor: tag.color + '20', color: tag.color }}
            >
              <Hash size={11} />
              <span>{tag.name}</span>
              <button
                type="button"
                onClick={() => removeSelectedTag(tag.id)}
                className="ml-0.5 opacity-70 hover:opacity-100"
                aria-label={`Remove tag ${tag.name}`}
              >
                <X size={10} />
              </button>
            </span>
          ))}
          {showChip && (
            <>
              <span className="inline-flex items-center gap-1 text-xs bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 rounded-full px-2.5 py-1 font-medium">
                <CalendarDays size={12} />
                <span>{chipLabel}</span>
                <button
                  type="button"
                  onClick={() => setDismissed(true)}
                  className="ml-0.5 hover:text-blue-900 dark:hover:text-blue-100"
                  aria-label="Remove date"
                >
                  <X size={10} />
                </button>
              </span>
              <span className="text-xs text-gray-400 dark:text-gray-500">ESC to remove</span>
            </>
          )}
        </div>
      )}
    </form>
  );
}
