interface LayoutSplitterProps {
  orientation: 'vertical' | 'horizontal';
  onDragDelta: (deltaPx: number) => void;
  title?: string;
}

export function LayoutSplitter({
  orientation,
  onDragDelta,
  title = 'Drag to resize panels',
}: LayoutSplitterProps) {
  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    let lastPos = orientation === 'vertical' ? e.clientX : e.clientY;

    const onMove = (ev: PointerEvent) => {
      const curPos = orientation === 'vertical' ? ev.clientX : ev.clientY;
      const delta = curPos - lastPos;
      if (delta !== 0) {
        lastPos = curPos;
        onDragDelta(delta);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  if (orientation === 'vertical') {
    return (
      <div
        onPointerDown={handlePointerDown}
        title={title}
        className="w-1.5 shrink-0 bg-[#1a1d24] hover:bg-[#00d4c6]/70 active:bg-[#00d4c6] cursor-col-resize transition-colors border-x border-[#262932]/60"
      />
    );
  }

  return (
    <div
      onPointerDown={handlePointerDown}
      title={title}
      className="h-1.5 shrink-0 bg-[#1a1d24] hover:bg-[#00d4c6]/70 active:bg-[#00d4c6] cursor-row-resize transition-colors border-y border-[#262932]/60"
    />
  );
}
