import { useEffect, useState } from 'react';
import { HTTPError } from 'ky';
import { Pencil, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { listTags, updateTag, deleteTag } from '../../api/tags';
import { useSignalR } from '../../hooks/useSignalR';
import { TagFormModal } from '../tags/TagFormModal';
import type { TagFull } from '../../types/api';

export function TagsSettings() {
  const [tags, setTags] = useState<TagFull[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingTag, setEditingTag] = useState<TagFull | null>(null);

  const fetchTags = () =>
    listTags()
      .then(setTags, () => { toast.error('Failed to load tags'); })
      .finally(() => setLoading(false));

  useEffect(() => { fetchTags(); }, []);
  useSignalR(fetchTags);

  const handleEditSubmit = async (data: { name: string; color: string }) => {
    if (!editingTag) return;
    try {
      await updateTag(editingTag.id, data);
      setEditingTag(null);
      await fetchTags();
    } catch (err) {
      if (err instanceof HTTPError && err.response.status === 409) {
        toast.error(`A tag named "${data.name}" already exists`);
      } else {
        toast.error('Failed to update tag');
      }
    }
  };

  const handleDelete = async (tag: TagFull) => {
    if (!confirm(`Delete tag "${tag.name}"? It will be removed from all tasks.`)) return;
    try {
      await deleteTag(tag.id);
      await fetchTags();
    } catch {
      toast.error('Failed to delete tag');
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600 dark:text-gray-400">
        All your tags, including ones not assigned to any open task. The sidebar only lists tags in use.
      </p>

      {loading ? (
        <p className="text-sm text-gray-400 dark:text-gray-500">Loading…</p>
      ) : tags.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">
          You have no tags yet. Type <span className="font-mono">#name</span> when adding a task to create one.
        </p>
      ) : (
        <ul className="rounded-md border border-gray-200 dark:border-gray-700 divide-y divide-gray-100 dark:divide-gray-700" data-testid="tags-settings-list">
          {tags.map(tag => (
            <li key={tag.id} className="flex items-center gap-3 px-3 py-2" data-testid="tags-settings-row">
              <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: tag.color }} />
              <span className="flex-1 min-w-0 text-sm text-gray-800 dark:text-gray-200 truncate">{tag.name}</span>
              <span className="shrink-0 text-xs text-gray-400 dark:text-gray-500">
                {tag.taskCount === 0 ? 'No open tasks' : `${tag.taskCount} open ${tag.taskCount === 1 ? 'task' : 'tasks'}`}
              </span>
              <button
                type="button"
                onClick={() => setEditingTag(tag)}
                aria-label={`Edit tag ${tag.name}`}
                title="Rename or recolor"
                className="p-1.5 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 dark:hover:text-gray-200 dark:hover:bg-gray-700 transition-colors"
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                onClick={() => handleDelete(tag)}
                aria-label={`Delete tag ${tag.name}`}
                title="Delete"
                className="p-1.5 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-400 dark:hover:bg-red-900/20 transition-colors"
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {editingTag && (
        <TagFormModal
          onClose={() => setEditingTag(null)}
          onSubmit={handleEditSubmit}
          initial={{ name: editingTag.name, color: editingTag.color }}
        />
      )}
    </div>
  );
}
