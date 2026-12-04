import { GripHorizontal } from 'lucide-react';
import { useState, type RefObject } from 'react';
import { clamp } from '../utils/time';

export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
}

interface FloatingWindowProps {
  title: string;
  rect: WindowRect;
  otherRects?: WindowRect[];
  minWidth?: number;
  minHeight?: number;
  boundsRef: RefObject<HTMLDivElement | null>;
  onChange: (patch: Partial<WindowRect>) => void;
  onFocus: () => void;
  children: React.ReactNode;
}

type ResizeDir = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

const SNAP_THRESHOLD = 14;
const SNAP_GAP = 6;

function snapAxis(
  candidate: number,
  targets: number[],
  threshold = SNAP_THRESHOLD
): { value: number; snapped: boolean } {
  let best = candidate;
  let bestDist = threshold;
  let snapped = false;
  for (const t of targets) {
    const dist = Math.abs(candidate - t);
    if (dist < bestDist) {
      bestDist = dist;
      best = t;
      snapped = true;
    }
  }
  return { value: best, snapped };
}

export function FloatingWindow({
  title,
  rect,
  otherRects = [],
  minWidth = 220,
  minHeight = 160,
  boundsRef,
  onChange,
  onFocus,
  children,
}: FloatingWindowProps) {
  const [isSnapped, setIsSnapped] = useState(false);

  const handleMovePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    onFocus();

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = rect.x;
    const origY = rect.y;
    const w = rect.width;
    const h = rect.height;

    const onMove = (ev: PointerEvent) => {
      const bounds = boundsRef.current?.getBoundingClientRect();
      const boundsW = bounds ? bounds.width : 1600;
      const boundsH = bounds ? bounds.height : 900;
      const maxX = Math.max(0, boundsW - 80);
      const maxY = Math.max(0, boundsH - 32);

      const rawX = clamp(origX + (ev.clientX - startX), 0, maxX);
      const rawY = clamp(origY + (ev.clientY - startY), 0, maxY);

      // Build magnetic X & Y snap targets from workspace edges & other windows
      const xLeftTargets = [SNAP_GAP, boundsW - SNAP_GAP - w];
      const yTopTargets = [SNAP_GAP, boundsH - SNAP_GAP - h];

      for (const o of otherRects) {
        xLeftTargets.push(
          o.x,
          o.x + o.width + SNAP_GAP,
          o.x - SNAP_GAP - w,
          o.x + o.width - w
        );
        yTopTargets.push(
          o.y,
          o.y + o.height + SNAP_GAP,
          o.y - SNAP_GAP - h,
          o.y + o.height - h
        );
      }

      const sx = snapAxis(rawX, xLeftTargets);
      const sy = snapAxis(rawY, yTopTargets);
      setIsSnapped(sx.snapped || sy.snapped);

      onChange({
        x: clamp(sx.value, 0, maxX),
        y: clamp(sy.value, 0, maxY),
      });
    };

    const onUp = () => {
      setIsSnapped(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleResizePointerDown = (e: React.PointerEvent, dir: ResizeDir) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    onFocus();

    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...rect };

    const onMove = (ev: PointerEvent) => {
      const bounds = boundsRef.current?.getBoundingClientRect();
      const boundsW = bounds ? bounds.width : 1600;
      const boundsH = bounds ? bounds.height : 900;

      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      const patch: Partial<WindowRect> = {};
      let snappedAny = false;

      const xRightTargets = [boundsW - SNAP_GAP];
      const xLeftTargets = [SNAP_GAP];
      const yBottomTargets = [boundsH - SNAP_GAP];
      const yTopTargets = [SNAP_GAP];

      for (const o of otherRects) {
        xRightTargets.push(o.x - SNAP_GAP, o.x + o.width);
        xLeftTargets.push(o.x + o.width + SNAP_GAP, o.x);
        yBottomTargets.push(o.y - SNAP_GAP, o.y + o.height);
        yTopTargets.push(o.y + o.height + SNAP_GAP, o.y);
      }

      if (dir.includes('e')) {
        const rawRight = orig.x + Math.max(minWidth, orig.width + dx);
        const snappedRight = snapAxis(rawRight, xRightTargets);
        if (snappedRight.snapped) snappedAny = true;
        patch.width = Math.max(minWidth, snappedRight.value - orig.x);
      }
      if (dir.includes('s')) {
        const rawBottom = orig.y + Math.max(minHeight, orig.height + dy);
        const snappedBottom = snapAxis(rawBottom, yBottomTargets);
        if (snappedBottom.snapped) snappedAny = true;
        patch.height = Math.max(minHeight, snappedBottom.value - orig.y);
      }
      if (dir.includes('w')) {
        const origRight = orig.x + orig.width;
        const rawLeft = Math.max(0, Math.min(origRight - minWidth, orig.x + dx));
        const snappedLeft = snapAxis(rawLeft, xLeftTargets);
        if (snappedLeft.snapped) snappedAny = true;
        const finalLeft = Math.max(0, Math.min(origRight - minWidth, snappedLeft.value));
        patch.x = finalLeft;
        patch.width = origRight - finalLeft;
      }
      if (dir.includes('n')) {
        const origBottom = orig.y + orig.height;
        const rawTop = Math.max(0, Math.min(origBottom - minHeight, orig.y + dy));
        const snappedTop = snapAxis(rawTop, yTopTargets);
        if (snappedTop.snapped) snappedAny = true;
        const finalTop = Math.max(0, Math.min(origBottom - minHeight, snappedTop.value));
        patch.y = finalTop;
        patch.height = origBottom - finalTop;
      }

      setIsSnapped(snappedAny);
      onChange(patch);
    };

    const onUp = () => {
      setIsSnapped(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      onPointerDown={onFocus}
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        zIndex: rect.zIndex,
      }}
      className={`absolute flex flex-col rounded-lg border bg-[#14161b] shadow-2xl overflow-hidden transition-colors ${
        isSnapped ? 'border-[#00d4c6]' : 'border-[#2c303b]'
      }`}
    >
      {/* Draggable Window Title Bar */}
      <div
        onPointerDown={handleMovePointerDown}
        title="Drag to move (magnetically snaps to nearby windows & edges)"
        className="h-6 px-2.5 bg-[#101216] border-b border-[#242833] flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none shrink-0"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <GripHorizontal className="w-3.5 h-3.5 text-[#6d7382] shrink-0" />
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#9aa0ad] truncate">
            {title}
          </span>
        </div>
      </div>

      {/* Window Body */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {children}
      </div>

      {/* Edge & Corner Resize Handles */}
      <div
        onPointerDown={(e) => handleResizePointerDown(e, 'n')}
        className="absolute top-0 left-2 right-2 h-1 cursor-ns-resize"
      />
      <div
        onPointerDown={(e) => handleResizePointerDown(e, 's')}
        className="absolute bottom-0 left-2 right-2 h-1.5 cursor-ns-resize hover:bg-[#00d4c6]/40"
      />
      <div
        onPointerDown={(e) => handleResizePointerDown(e, 'w')}
        className="absolute top-2 bottom-2 left-0 w-1 cursor-ew-resize"
      />
      <div
        onPointerDown={(e) => handleResizePointerDown(e, 'e')}
        className="absolute top-2 bottom-2 right-0 w-1.5 cursor-ew-resize hover:bg-[#00d4c6]/40"
      />
      <div
        onPointerDown={(e) => handleResizePointerDown(e, 'nw')}
        className="absolute top-0 left-0 w-2.5 h-2.5 cursor-nwse-resize"
      />
      <div
        onPointerDown={(e) => handleResizePointerDown(e, 'ne')}
        className="absolute top-0 right-0 w-2.5 h-2.5 cursor-nesw-resize"
      />
      <div
        onPointerDown={(e) => handleResizePointerDown(e, 'sw')}
        className="absolute bottom-0 left-0 w-2.5 h-2.5 cursor-nesw-resize"
      />
      <div
        onPointerDown={(e) => handleResizePointerDown(e, 'se')}
        className="absolute bottom-0 right-0 w-3 h-3 cursor-nwse-resize hover:bg-[#00d4c6]/60 rounded-tl-xs"
      />
    </div>
  );
}
