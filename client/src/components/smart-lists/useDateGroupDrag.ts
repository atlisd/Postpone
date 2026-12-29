import { useEffect, useRef, useState } from 'react';
import { useDndMonitor, type Active } from '@dnd-kit/core';

type Point = { x: number; y: number };

/**
 * Date of the visible group under a point. Reads the DOM rather than dnd-kit's droppable rects:
 * those ignore clipping, so a group scrolled out of view would still catch drops made on the page
 * header, and they go stale when a sync refetch changes the list mid-drag.
 */
function dateGroupAt({ x, y }: Point): string | null {
  const target = document.elementsFromPoint(x, y).find(el => !el.closest('[data-task-drag-ghost]'));
  return target?.closest<HTMLElement>('[data-date-group]')?.dataset.dateGroup ?? null;
}

/**
 * Lets task rows be dropped on date groups, which are elements carrying `data-date-group="yyyy-MM-dd"`.
 * Listens in on AppShell's DndContext, which still handles drops on sidebar projects.
 */
export function useDateGroupDrag(enabled: boolean, onDrop: (dragId: string, date: string) => void) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [overDate, setOverDate] = useState<string | null>(null);
  const pointerRef = useRef<Point>({ x: 0, y: 0 });

  // Captured on window, so the position is current before dnd-kit handles the same event
  useEffect(() => {
    if (!enabled) return;
    const track = (e: PointerEvent) => { pointerRef.current = { x: e.clientX, y: e.clientY }; };
    window.addEventListener('pointermove', track, true);
    window.addEventListener('pointerup', track, true);
    return () => {
      window.removeEventListener('pointermove', track, true);
      window.removeEventListener('pointerup', track, true);
    };
  }, [enabled]);

  /** The dragged row's id, or null for drags that can't land on a date. Keyboard drags have no pointer to aim with. */
  const rowIdOf = ({ active, activatorEvent }: { active: Active; activatorEvent: Event }) =>
    enabled && active.data.current?.type === 'task-item' && activatorEvent instanceof PointerEvent
      ? String(active.id)
      : null;

  const reset = () => {
    setDraggedId(null);
    setOverDate(null);
  };

  useDndMonitor({
    onDragStart: event => setDraggedId(rowIdOf(event)),
    // Also fires when auto-scroll moves the list under a pointer that is holding still
    onDragMove: event => {
      if (rowIdOf(event)) setOverDate(dateGroupAt(pointerRef.current));
    },
    onDragEnd: event => {
      reset();
      const dragId = rowIdOf(event);
      const date = dragId && dateGroupAt(pointerRef.current);
      if (date) onDrop(dragId, date);
    },
    onDragCancel: reset,
  });

  return { draggedId, overDate };
}
