import { createPortal } from 'react-dom';
import { DragOverlay } from '@dnd-kit/core';
import { GripVertical } from 'lucide-react';
import type { TaskResponse } from '../../types/api';

/** The floating task that follows the pointer while a row is dragged between date groups. */
export function TaskDragGhost({ task }: { task: TaskResponse | undefined }) {
  return createPortal(
    // No drop animation: it flies back to the row's old position, even after a successful move.
    // The overlay is as wide as the row, so only the visible chip may take pointer events.
    <DragOverlay dropAnimation={null} className="pointer-events-none">
      {task && (
        <div data-task-drag-ghost data-testid="task-drag-ghost" className="flex h-full items-center cursor-grabbing">
          <div className="pointer-events-auto flex max-w-xs items-center gap-2 pl-0.5 pr-3 py-2 rounded-md text-sm shadow-lg ring-1 ring-black/5 dark:ring-white/10 bg-white dark:bg-gray-800 text-gray-900 dark:text-white">
            <GripVertical size={14} className="shrink-0 text-gray-400 dark:text-gray-500" />
            <span className="truncate">{task.title}</span>
          </div>
        </div>
      )}
    </DragOverlay>,
    document.body,
  );
}
