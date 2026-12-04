import {
  ArrowLeftRight,
  Captions,
  Film,
  Layers,
  Loader2,
  Maximize2,
  Music,
  Package,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  Type,
  Ungroup,
  VolumeX,
  X,
  Zap,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type {
  CustomAssetItem,
  GraphicPreset,
  MediaAsset,
  TextClip,
  TimelineClip,
  TimelineGap,
  TimelineTrack,
  TrackType,
} from '../types/editor';
import { clamp, formatDuration } from '../utils/time';
import { findTrackGaps, MIN_CLIP_DURATION, snapTime } from '../utils/timeline';

interface TimelineProps {
  height: number;
  fillHeight?: boolean;
  onResizeHeight: (h: number) => void;
  clips: TimelineClip[];
  tracks: TimelineTrack[];
  onAddTrack: (type: TrackType) => void;
  onRemoveTrack: (type: TrackType, index: number) => void;
  onRemoveEmptyTracks: () => void;
  mediaAssets: MediaAsset[];
  selectedClipId: string | null;
  selectedClipIds: string[];
  onSelectClip: (id: string | null, additive?: boolean) => void;
  onSelectClips: (ids: string[]) => void;
  selectedGaps: TimelineGap[];
  onSelectGap: (gap: TimelineGap, additive?: boolean) => void;
  onSelectGaps: (gaps: TimelineGap[]) => void;
  onDeleteGaps: (gaps: TimelineGap[]) => void;
  playhead: number;
  projectDuration: number;
  onSeek: (time: number) => void;
  zoom: number;
  onZoomChange: (zoom: number) => void;
  onSplit: () => void;
  onDelete: () => void;
  onCreateCompound?: () => void;
  onUncompound?: () => void;
  renderScope?: 'timeline' | 'selected';
  onRenderScopeChange?: (scope: 'timeline' | 'selected') => void;
  onRender?: () => void;
  isTimelineRendered?: boolean;
  compoundRenderStatus?: string | null;
  canRemoveSilence?: boolean;
  onRemoveSilence?: () => void;
  onUpdateClip: (
    id: string,
    patch: Partial<TimelineClip>,
    recordHistory?: boolean
  ) => void;
  onPushHistory: (snapshot: TimelineClip[]) => void;
  onDropMedia: (asset: MediaAsset, startTime: number, trackIndex?: number) => void;
  onDropCustomAsset?: (
    item: CustomAssetItem,
    startTime: number,
    trackIndex?: number
  ) => void;
  onDropText?: (
    preset: Partial<TextClip>,
    startTime: number,
    trackIndex?: number
  ) => void;
  onDropGraphic?: (
    preset: GraphicPreset,
    startTime: number,
    trackIndex?: number
  ) => void;
}

const TRACK_STYLE: Record<
  TrackType,
  { heightClass: string; icon: typeof Film }
> = {
  captions: { heightClass: 'h-9', icon: Captions },
  text: { heightClass: 'h-9', icon: Type },
  graphics: { heightClass: 'h-10', icon: Sparkles },
  video: { heightClass: 'h-12', icon: Film },
  audio: { heightClass: 'h-10', icon: Music },
};

export function Timeline({
  height,
  fillHeight = false,
  onResizeHeight,
  clips,
  tracks,
  onAddTrack,
  onRemoveTrack,
  onRemoveEmptyTracks,
  mediaAssets,
  selectedClipId,
  selectedClipIds,
  onSelectClip,
  onSelectClips,
  selectedGaps,
  onSelectGap,
  onSelectGaps,
  onDeleteGaps,
  playhead,
  projectDuration,
  onSeek,
  zoom,
  onZoomChange,
  onSplit,
  onDelete,
  onCreateCompound,
  onUncompound,
  renderScope = 'timeline',
  onRenderScopeChange,
  onRender,
  isTimelineRendered = false,
  compoundRenderStatus,
  canRemoveSilence,
  onRemoveSilence,
  onUpdateClip,
  onPushHistory,
  onDropMedia,
  onDropCustomAsset,
  onDropText,
  onDropGraphic,
}: TimelineProps) {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const lanesContainerRef = useRef<HTMLDivElement>(null);
  const [marquee, setMarquee] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);

  const assetMap = useMemo(() => {
    const map = new Map<string, MediaAsset>();
    for (const a of mediaAssets) map.set(a.id, a);
    return map;
  }, [mediaAssets]);

  const { gapsByTrack, allGaps, betweenGaps } = useMemo(() => {
    const map = new Map<string, TimelineGap[]>();
    const all: TimelineGap[] = [];
    for (const track of tracks) {
      const trackGaps = findTrackGaps(clips, track.type, track.index);
      map.set(`${track.type}:${track.index}`, trackGaps);
      all.push(...trackGaps);
    }
    return {
      gapsByTrack: map,
      allGaps: all,
      betweenGaps: all.filter((g) => !g.isLeading),
    };
  }, [clips, tracks]);

  const selectedGapIdSet = useMemo(
    () => new Set(selectedGaps.map((g) => g.id)),
    [selectedGaps]
  );

  const emptyTrackCount = useMemo(() => {
    const nonEmpty = tracks.filter((t) =>
      clips.some((c) => c.trackType === t.type && (c.trackIndex ?? 0) === t.index)
    );
    if (nonEmpty.length > 0) return tracks.length - nonEmpty.length;
    return Math.max(0, tracks.length - 1);
  }, [tracks, clips]);

  const allBetweenGapsSelected =
    betweenGaps.length > 0 &&
    betweenGaps.every((g) => selectedGapIdSet.has(g.id));

  const selectedSingleClip = useMemo(
    () =>
      selectedClipIds.length === 1
        ? clips.find((c) => c.id === selectedClipIds[0])
        : undefined,
    [clips, selectedClipIds]
  );

  const selectedCompoundClip =
    selectedSingleClip?.trackType === 'video' && selectedSingleClip.isCompound
      ? selectedSingleClip
      : undefined;

  const canCreateCompound =
    selectedClipIds.length >= 2 ||
    (selectedClipIds.length === 1 && !selectedCompoundClip);

  const timelineTotalSec =
    projectDuration > 0 ? Math.max(10, Math.ceil(projectDuration + 1)) : 30;
  const timelineWidthPx = timelineTotalSec * zoom;

  const tickInterval =
    zoom >= 80 ? 1 : zoom >= 40 ? 2 : zoom >= 15 ? 5 : zoom >= 6 ? 15 : zoom >= 2 ? 30 : 60;
  const ticks = useMemo(() => {
    const arr: number[] = [];
    for (let t = 0; t <= timelineTotalSec; t += tickInterval) {
      arr.push(t);
    }
    return arr;
  }, [timelineTotalSec, tickInterval]);

  const handleFitTimeline = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const availW = Math.max(120, el.clientWidth - 112 - 16);
    const fitZoom = clamp(
      Math.floor((availW / timelineTotalSec) * 10) / 10,
      0.5,
      160
    );
    onZoomChange(fitZoom);
    requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollLeft = 0;
      }
    });
  };

  // Mouse wheel shortcuts: Alt+Scroll = horizontal move, Shift+Scroll = scrub playhead
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const container = scrollContainerRef.current;
    if (!container) return;

    if (e.altKey) {
      e.preventDefault();
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      container.scrollLeft += delta;
      return;
    }

    if (e.shiftKey) {
      e.preventDefault();
      const step = e.deltaY > 0 ? 0.25 : -0.25;
      onSeek(Math.max(0, playhead + step));
    }
  };

  // Resize timeline panel vertically
  const handleResizePointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const startY = e.clientY;
    const startH = height;

    const onMove = (ev: PointerEvent) => {
      const next = clamp(startH + (startY - ev.clientY), 190, 480);
      onResizeHeight(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Scrub playhead from ruler or playhead handle
  const handleRulerPointerDown = (e: React.PointerEvent) => {
    e.preventDefault();
    const container = scrollContainerRef.current;
    if (!container) return;

    const updateFromClientX = (clientX: number) => {
      const rect = container.getBoundingClientRect();
      const x = clientX - rect.left + container.scrollLeft - 112;
      const t = Math.max(0, x / zoom);
      onSeek(t);
    };

    updateFromClientX(e.clientX);

    const onMove = (ev: PointerEvent) => updateFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Marquee / box multi-selection on empty timeline lanes
  const handleLanesPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const lanesEl = lanesContainerRef.current;
    if (!lanesEl) return;

    const lanesRect = lanesEl.getBoundingClientRect();
    const startX = e.clientX - lanesRect.left;
    const startY = e.clientY - lanesRect.top;
    const additive = e.shiftKey || e.ctrlKey || e.metaKey;
    const initialSelection = additive ? [...selectedClipIds] : [];
    let dragged = false;

    const onMove = (ev: PointerEvent) => {
      const curX = ev.clientX - lanesRect.left;
      const curY = ev.clientY - lanesRect.top;
      if (Math.abs(curX - startX) > 4 || Math.abs(curY - startY) > 4) {
        dragged = true;
      }
      if (!dragged) return;

      const left = Math.min(startX, curX);
      const top = Math.min(startY, curY);
      const width = Math.abs(curX - startX);
      const height = Math.abs(curY - startY);
      setMarquee({ left, top, width, height });

      // Compute intersecting clips
      const selStartSec = left / zoom;
      const selEndSec = (left + width) / zoom;
      const laneEls = Array.from(
        lanesEl.querySelectorAll<HTMLElement>('[data-track-type]')
      );
      const hitTrackKeys = new Set<string>();
      for (const laneEl of laneEls) {
        const laneTop = laneEl.offsetTop;
        const laneBottom = laneTop + laneEl.offsetHeight;
        if (laneBottom >= top && laneTop <= top + height) {
          const tType = laneEl.getAttribute('data-track-type');
          const tIdx = laneEl.getAttribute('data-track-index');
          if (tType && tIdx !== null) hitTrackKeys.add(`${tType}:${tIdx}`);
        }
      }

      const hits = clips
        .filter((c) => {
          const key = `${c.trackType}:${c.trackIndex ?? 0}`;
          if (!hitTrackKeys.has(key)) return false;
          const cEnd = c.startTime + c.duration;
          return cEnd >= selStartSec && c.startTime <= selEndSec;
        })
        .map((c) => c.id);

      const merged = Array.from(new Set([...initialSelection, ...hits]));
      onSelectClips(merged);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setMarquee(null);
      if (!dragged) {
        const gapEl = (e.target as HTMLElement | null)?.closest<HTMLElement>(
          '[data-gap-id]'
        );
        const gapId = gapEl?.getAttribute('data-gap-id');
        if (gapId) {
          const gap = allGaps.find((g) => g.id === gapId);
          if (gap) {
            onSelectGap(gap, additive);
            return;
          }
        }
        if (!additive) {
          onSelectClip(null);
          onSelectGaps([]);
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Move clip horizontally (and vertically across layers of the same trackType, or move multi-selection together)
  const handleClipMovePointerDown = (
    e: React.PointerEvent,
    clip: TimelineClip
  ) => {
    e.stopPropagation();
    const isAlreadyInMulti =
      selectedClipIds.includes(clip.id) && selectedClipIds.length > 1;
    if (!isAlreadyInMulti) {
      onSelectClip(clip.id, e.shiftKey || e.ctrlKey || e.metaKey);
    }

    const startX = e.clientX;
    const origStart = clip.startTime;
    const origTrackIndex = clip.trackIndex ?? 0;
    const snapshot = clips;
    const movingIds = isAlreadyInMulti ? new Set(selectedClipIds) : new Set([clip.id]);
    const origStarts = new Map<string, number>();
    for (const c of snapshot) {
      if (movingIds.has(c.id)) origStarts.set(c.id, c.startTime);
    }
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dxSec = (ev.clientX - startX) / zoom;
      if (Math.abs(dxSec) > 0.02) moved = true;

      if (isAlreadyInMulti) {
        const minOrig = Math.min(...Array.from(origStarts.values()));
        const clampedDx = Math.max(-minOrig, dxSec);
        for (const id of movingIds) {
          const base = origStarts.get(id) ?? 0;
          onUpdateClip(id, { startTime: Math.max(0, base + clampedDx) }, false);
        }
        return;
      }

      const rawStart = Math.max(0, origStart + dxSec);
      const snapped = snapTime(rawStart, snapshot, clip.id, playhead, zoom);

      let nextTrackIndex = origTrackIndex;
      const els = document.elementsFromPoint(ev.clientX, ev.clientY);
      for (const el of els) {
        const laneType = el.getAttribute('data-track-type');
        const laneIdx = el.getAttribute('data-track-index');
        if (laneType === clip.trackType && laneIdx !== null) {
          nextTrackIndex = Number(laneIdx);
          if (nextTrackIndex !== origTrackIndex) moved = true;
          break;
        }
      }

      onUpdateClip(
        clip.id,
        { startTime: snapped, trackIndex: nextTrackIndex },
        false
      );
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (moved) onPushHistory(snapshot);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Trim left or right edge
  const handleTrimPointerDown = (
    e: React.PointerEvent,
    clip: TimelineClip,
    edge: 'left' | 'right'
  ) => {
    e.stopPropagation();
    e.preventDefault();
    onSelectClip(clip.id);

    const startX = e.clientX;
    const origStart = clip.startTime;
    const origDuration = clip.duration;
    const origSourceStart = clip.sourceStart;
    const speed = clip.trackType === 'video' ? clip.speed : 1;
    const isBoundedMedia =
      clip.trackType === 'audio' ||
      (clip.trackType === 'video' && clip.mediaType === 'video');
    const snapshot = clips;
    let changed = false;

    const onMove = (ev: PointerEvent) => {
      const dxSec = (ev.clientX - startX) / zoom;
      if (Math.abs(dxSec) > 0.01) changed = true;

      if (edge === 'left') {
        const minDelta = isBoundedMedia
          ? -origSourceStart / speed
          : -origStart;
        const maxDelta = origDuration - MIN_CLIP_DURATION;
        const clampedDelta = clamp(
          dxSec,
          Math.max(minDelta, -origStart),
          maxDelta
        );

        onUpdateClip(
          clip.id,
          {
            startTime: origStart + clampedDelta,
            duration: origDuration - clampedDelta,
            sourceStart: isBoundedMedia
              ? Math.max(0, origSourceStart + clampedDelta * speed)
              : origSourceStart,
          },
          false
        );
      } else {
        const maxDuration = isBoundedMedia
          ? (clip.sourceDuration - origSourceStart) / speed
          : 600;
        const nextDuration = clamp(
          origDuration + dxSec,
          MIN_CLIP_DURATION,
          Math.max(MIN_CLIP_DURATION, maxDuration)
        );
        onUpdateClip(clip.id, { duration: nextDuration }, false);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (changed) onPushHistory(snapshot);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Drag & drop from Media/Audio/Text sidebar onto a specific track layer
  const handleTrackDrop = (
    e: React.DragEvent,
    targetTrack: TrackType,
    targetIndex: number
  ) => {
    e.preventDefault();
    const container = scrollContainerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const x = e.clientX - rect.left + container.scrollLeft - 112;
    const dropTime = Math.max(0, x / zoom);

    const graphicPayload = e.dataTransfer.getData('application/x-cutlite-graphic');
    if (graphicPayload && targetTrack === 'graphics') {
      try {
        const preset = JSON.parse(graphicPayload) as GraphicPreset;
        onDropGraphic?.(preset, dropTime, targetIndex);
      } catch {
        // Ignore invalid payload
      }
      return;
    }

    const textPayload = e.dataTransfer.getData('application/x-cutlite-text');
    if (textPayload && (targetTrack === 'text' || targetTrack === 'captions')) {
      try {
        const preset = JSON.parse(textPayload) as Partial<TextClip>;
        onDropText?.(preset, dropTime, targetIndex);
      } catch {
        onDropText?.({}, dropTime, targetIndex);
      }
      return;
    }

    const customAssetPayload = e.dataTransfer.getData(
      'application/x-cutlite-custom-asset'
    );
    if (customAssetPayload) {
      try {
        const item = JSON.parse(customAssetPayload) as CustomAssetItem;
        if (targetTrack === 'audio' && item.mediaType !== 'audio') return;
        if (targetTrack === 'video' && item.mediaType === 'audio') return;
        if (
          targetTrack === 'text' ||
          targetTrack === 'captions' ||
          targetTrack === 'graphics'
        ) {
          return;
        }
        onDropCustomAsset?.(item, dropTime, targetIndex);
      } catch {
        // Ignore invalid payload
      }
      return;
    }

    const assetId = e.dataTransfer.getData('application/x-cutlite-media');
    if (!assetId) return;
    const asset = assetMap.get(assetId);
    if (!asset) return;

    if (targetTrack === 'audio' && asset.type !== 'audio') return;
    if (targetTrack === 'video' && asset.type === 'audio') return;
    if (targetTrack === 'text' || targetTrack === 'captions') return;

    onDropMedia(asset, dropTime, targetIndex);
  };

  return (
    <section
      style={fillHeight ? undefined : { height }}
      className={`${
        fillHeight ? 'h-full w-full' : 'shrink-0 border-t border-[#262932]'
      } bg-[#14161b] flex flex-col select-none relative`}
    >
      {/* Top Resize Handle (docked mode only) */}
      {!fillHeight && (
        <div
          onPointerDown={handleResizePointerDown}
          title="Drag to resize timeline"
          className="h-1.5 w-full cursor-ns-resize hover:bg-[#00d4c6]/50 transition-colors shrink-0"
        />
      )}

      {/* Timeline Toolbar */}
      <div className="min-h-9 py-1 px-3 border-b border-[#22252e] flex flex-wrap items-center justify-between gap-2 shrink-0 bg-[#16181d]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onSplit}
            title="Split clip at playhead (E)"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-[#d0d4dc] hover:text-white hover:bg-[#232630] transition-colors cursor-pointer"
          >
            <Scissors className="w-3.5 h-3.5" />
            <span>Split</span>
          </button>

          <button
            type="button"
            onClick={onDelete}
            disabled={selectedClipIds.length === 0 && selectedGaps.length === 0}
            title={
              selectedGaps.length > 0
                ? 'Delete selected blank space (F / Delete)'
                : 'Delete selected clip (F / Delete)'
            }
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-[#d0d4dc] hover:text-red-400 hover:bg-[#232630] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>
              {selectedGaps.length > 0
                ? `Delete Gap${selectedGaps.length > 1 ? `s (${selectedGaps.length})` : ''}`
                : 'Delete'}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              onSelectGaps(allBetweenGapsSelected ? [] : betweenGaps)
            }
            disabled={betweenGaps.length === 0}
            title={
              allBetweenGapsSelected
                ? 'Clear blank space selection'
                : `Select all ${betweenGaps.length} blank space(s) between clips`
            }
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs transition-colors cursor-pointer disabled:opacity-35 disabled:pointer-events-none ${
              allBetweenGapsSelected
                ? 'bg-[#00d4c6]/15 text-[#00d4c6] border border-[#00d4c6]/50'
                : 'text-[#d0d4dc] hover:text-[#00d4c6] hover:bg-[#232630]'
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>
              Select Gaps{betweenGaps.length > 0 ? ` (${betweenGaps.length})` : ''}
            </span>
          </button>

          {onRemoveSilence && (
            <button
              type="button"
              onClick={onRemoveSilence}
              disabled={!canRemoveSilence}
              title="Remove silent parts from selected video/audio clip"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-[#d0d4dc] hover:text-[#00d4c6] hover:bg-[#232630] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
            >
              <VolumeX className="w-3.5 h-3.5" />
              <span>Remove Silence</span>
            </button>
          )}

          {onCreateCompound && (
            <button
              type="button"
              onClick={onCreateCompound}
              disabled={!canCreateCompound}
              title="Group selected clips into a Compound Clip"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-[#d0d4dc] hover:text-[#a78bfa] hover:bg-[#232630] disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer"
            >
              <Package className="w-3.5 h-3.5" />
              <span>Compound</span>
            </button>
          )}

          {onUncompound && selectedCompoundClip && (
            <button
              type="button"
              onClick={onUncompound}
              title="Expand Compound Clip back into individual clips"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs text-[#c4b5fd] hover:text-white bg-[#2a234d]/60 hover:bg-[#382e66] transition-colors cursor-pointer"
            >
              <Ungroup className="w-3.5 h-3.5" />
              <span>Uncompound</span>
            </button>
          )}

          {onRender && (
            <div className="flex items-center gap-1 ml-0.5">
              {onRenderScopeChange && (
                <select
                  value={
                    renderScope === 'selected' && selectedSingleClip
                      ? 'selected'
                      : 'timeline'
                  }
                  onChange={(e) =>
                    onRenderScopeChange(
                      e.target.value as 'timeline' | 'selected'
                    )
                  }
                  aria-label="Render target"
                  title="Choose whether to render the whole timeline or the selected clip/compound"
                  className="bg-[#1e2028] border border-[#2a2d36] rounded px-1.5 py-1 text-[11px] text-[#d0d4dc] outline-none cursor-pointer"
                >
                  <option value="timeline">Whole Timeline</option>
                  <option value="selected" disabled={!selectedSingleClip}>
                    {selectedCompoundClip
                      ? 'Selected Compound'
                      : selectedSingleClip
                        ? 'Selected Clip'
                        : 'Selected Clip (none)'}
                  </option>
                </select>
              )}

              <button
                type="button"
                onClick={onRender}
                disabled={
                  Boolean(compoundRenderStatus) ||
                  clips.length === 0 ||
                  (renderScope === 'selected' && !selectedSingleClip)
                }
                title={
                  renderScope === 'selected' && selectedSingleClip
                    ? `Pre-render ${selectedSingleClip.name} for smoother playback`
                    : 'Pre-render the whole timeline for smoother playback'
                }
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs transition-colors cursor-pointer disabled:opacity-35 disabled:pointer-events-none ${
                  renderScope === 'timeline' && isTimelineRendered
                    ? 'bg-[#00d4c6]/15 text-[#00d4c6] border border-[#00d4c6]/50'
                    : 'text-[#d0d4dc] hover:text-[#00d4c6] hover:bg-[#232630]'
                }`}
              >
                {compoundRenderStatus ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00d4c6]" />
                    <span className="text-[#00d4c6]">{compoundRenderStatus}</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-3.5 h-3.5 text-[#00d4c6]" />
                    <span>
                      {renderScope === 'selected' && selectedSingleClip
                        ? selectedCompoundClip
                          ? 'Render Compound'
                          : 'Render Clip'
                        : isTimelineRendered
                          ? 'Rendered'
                          : 'Render'}
                    </span>
                  </>
                )}
              </button>
            </div>
          )}

          <div className="h-4 w-px bg-[#262932] mx-1" />

          {/* Add Layer Controls */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onAddTrack('video')}
              title="Add Video Overlay Layer"
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[#1e2028] border border-[#2a2d36] text-[#d0d4dc] hover:text-white hover:border-[#00d4c6]/60 cursor-pointer"
            >
              <Plus className="w-3 h-3 text-[#00d4c6]" />
              <span>Video</span>
            </button>
            <button
              type="button"
              onClick={() => onAddTrack('graphics')}
              title="Add Graphics Layer"
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[#1e2028] border border-[#2a2d36] text-[#d0d4dc] hover:text-white hover:border-[#00d4c6]/60 cursor-pointer"
            >
              <Plus className="w-3 h-3 text-[#00d4c6]" />
              <span>Graphics</span>
            </button>
            <button
              type="button"
              onClick={() => onAddTrack('text')}
              title="Add Text Layer"
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[#1e2028] border border-[#2a2d36] text-[#d0d4dc] hover:text-white hover:border-[#00d4c6]/60 cursor-pointer"
            >
              <Plus className="w-3 h-3 text-[#00d4c6]" />
              <span>Text</span>
            </button>
            <button
              type="button"
              onClick={() => onAddTrack('captions')}
              title="Add Captions Layer"
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[#1e2028] border border-[#2a2d36] text-[#d0d4dc] hover:text-white hover:border-[#00d4c6]/60 cursor-pointer"
            >
              <Plus className="w-3 h-3 text-[#00d4c6]" />
              <span>Captions</span>
            </button>
            <button
              type="button"
              onClick={() => onAddTrack('audio')}
              title="Add Audio Layer"
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[#1e2028] border border-[#2a2d36] text-[#d0d4dc] hover:text-white hover:border-[#00d4c6]/60 cursor-pointer"
            >
              <Plus className="w-3 h-3 text-[#00d4c6]" />
              <span>Audio</span>
            </button>
            <button
              type="button"
              onClick={onRemoveEmptyTracks}
              disabled={emptyTrackCount === 0}
              title={
                emptyTrackCount > 0
                  ? `Remove ${emptyTrackCount} empty layer(s) from timeline`
                  : 'No empty layers to remove'
              }
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[#1e2028] border border-[#2a2d36] text-[#d0d4dc] hover:text-red-400 hover:border-red-400/50 disabled:opacity-35 disabled:pointer-events-none cursor-pointer ml-1"
            >
              <Layers className="w-3 h-3" />
              <span>
                Remove Empty{emptyTrackCount > 0 ? ` (${emptyTrackCount})` : ''}
              </span>
            </button>
          </div>
        </div>

        {/* Navigation Hint + Zoom Controls */}
        <div className="flex items-center gap-3">
          <span className="hidden lg:inline text-[10px] text-[#6d7382]">
            Alt+Scroll: Move · Shift+Scroll: Scrub
          </span>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onZoomChange(clamp(zoom - 10, 0.5, 160))}
              title="Zoom out (-)"
              className="p-1 rounded text-[#9aa0ad] hover:text-white hover:bg-[#232630] cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <input
              type="range"
              min={0.5}
              max={160}
              step={0.5}
              value={zoom}
              onChange={(e) => onZoomChange(Number(e.target.value))}
              aria-label="Timeline zoom"
              className="editor-slider w-24"
            />
            <button
              type="button"
              onClick={() => onZoomChange(clamp(zoom + 10, 0.5, 160))}
              title="Zoom in (+)"
              className="p-1 rounded text-[#9aa0ad] hover:text-white hover:bg-[#232630] cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleFitTimeline}
              title="Fit timeline to view"
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-[#1e2028] border border-[#2a2d36] text-[#d0d4dc] hover:text-white hover:border-[#00d4c6]/60 cursor-pointer ml-1"
            >
              <Maximize2 className="w-3 h-3 text-[#00d4c6]" />
              <span>Fit</span>
            </button>
          </div>
        </div>
      </div>

      {/* Unified Scrollable Timeline Area (pinned scrollbars, sticky ruler & sticky track labels) */}
      <div
        ref={scrollContainerRef}
        onWheel={handleWheel}
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            onSelectClip(null);
            onSelectGaps([]);
          }
        }}
        className="flex-1 min-h-0 overflow-auto custom-scrollbar relative bg-[#111318]"
      >
        <div
          style={{ width: timelineWidthPx + 112 }}
          className="min-h-full flex flex-col relative"
        >
          {/* Top Row: Corner + Sticky Time Ruler */}
          <div className="h-6 flex sticky top-0 z-30 bg-[#16181d] border-b border-[#262932] shrink-0">
            <div className="w-28 shrink-0 sticky left-0 z-40 bg-[#14161b] border-r border-[#262932]" />
            <div
              onPointerDown={handleRulerPointerDown}
              style={{ width: timelineWidthPx }}
              className="relative cursor-pointer shrink-0"
            >
              {ticks.map((t) => (
                <div
                  key={t}
                  style={{ left: t * zoom }}
                  className="absolute top-0 bottom-0 flex flex-col justify-end pointer-events-none"
                >
                  <span className="text-[10px] font-mono text-[#7e8494] pl-1 leading-none mb-1">
                    {formatDuration(t)}
                  </span>
                  <div className="w-px h-1.5 bg-[#3a3e4b]" />
                </div>
              ))}
            </div>
          </div>

          {/* Body: Sticky Track Labels + Track Lanes */}
          <div className="flex flex-1 relative">
            {/* Sticky Left Track Labels Column */}
            <div className="w-28 shrink-0 sticky left-0 z-20 bg-[#14161b] border-r border-[#262932] flex flex-col gap-1.5 px-2 py-2">
              {tracks.map((track) => {
                const { heightClass, icon: Icon } = TRACK_STYLE[track.type];
                const canRemove =
                  tracks.filter((t) => t.type === track.type).length > 1;
                return (
                  <div
                    key={track.id}
                    className={`group ${heightClass} flex items-center justify-between gap-1 text-[11px] font-medium text-[#8c92a0] px-2 rounded bg-[#181b22] border border-[#22252e] shrink-0`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Icon className="w-3.5 h-3.5 text-[#00d4c6] shrink-0" />
                      <span className="truncate">{track.label}</span>
                    </div>
                    {canRemove && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveTrack(track.type, track.index);
                        }}
                        title={`Remove ${track.label}`}
                        aria-label={`Remove ${track.label}`}
                        className="p-0.5 rounded text-[#6d7382] hover:text-red-400 hover:bg-[#232630] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Track Lanes + Playhead */}
            <div
              ref={lanesContainerRef}
              onPointerDown={handleLanesPointerDown}
              style={{ width: timelineWidthPx }}
              className="flex flex-col gap-1.5 py-2 relative shrink-0"
            >
              {tracks.map((track) => {
                const { heightClass } = TRACK_STYLE[track.type];
                const trackClips = clips.filter(
                  (c) =>
                    c.trackType === track.type &&
                    (c.trackIndex ?? 0) === track.index
                );
                const trackGaps =
                  gapsByTrack.get(`${track.type}:${track.index}`) ?? [];
                return (
                  <div
                    key={track.id}
                    data-track-type={track.type}
                    data-track-index={track.index}
                    onDragOver={(e) => {
                      if (
                        e.dataTransfer.types.includes('application/x-cutlite-media') ||
                        e.dataTransfer.types.includes('application/x-cutlite-custom-asset') ||
                        e.dataTransfer.types.includes('application/x-cutlite-text') ||
                        e.dataTransfer.types.includes('application/x-cutlite-graphic')
                      ) {
                        e.preventDefault();
                      }
                    }}
                    onDrop={(e) => handleTrackDrop(e, track.type, track.index)}
                    className={`${heightClass} relative bg-[#171920]/80 border-y border-[#22252e]/70 shrink-0`}
                  >
                    {trackGaps.map((gap) => {
                      const isGapSelected = selectedGapIdSet.has(gap.id);
                      const leftPx = gap.startTime * zoom;
                      const widthPx = Math.max(4, gap.duration * zoom);
                      return (
                        <div
                          key={gap.id}
                          data-gap-id={gap.id}
                          style={{ left: leftPx, width: widthPx }}
                          title={`Blank space (${gap.duration.toFixed(2)}s) — Click to select, Delete to close gap`}
                          className={`group/gap absolute top-1 bottom-1 rounded border transition-colors flex items-center justify-center cursor-pointer ${
                            isGapSelected
                              ? 'bg-[#00d4c6]/18 border-dashed border-[#00d4c6] z-10'
                              : 'bg-transparent border-transparent hover:bg-[#00d4c6]/10 hover:border-dashed hover:border-[#00d4c6]/45'
                          }`}
                        >
                          {widthPx >= 42 && (
                            <span
                              className={`text-[10px] font-mono pointer-events-none select-none transition-opacity ${
                                isGapSelected
                                  ? 'text-[#00d4c6] opacity-100'
                                  : 'text-[#8c92a0] opacity-0 group-hover/gap:opacity-100'
                              }`}
                            >
                              {gap.duration.toFixed(1)}s
                            </span>
                          )}
                          {isGapSelected && widthPx >= 26 && (
                            <button
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteGaps([gap]);
                              }}
                              title="Delete this blank space"
                              aria-label="Delete blank space"
                              className="ml-1 p-0.5 rounded bg-[#14161b]/90 text-[#00d4c6] hover:text-red-400 hover:bg-[#232630] cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                    {trackClips.map((clip) => {
                      const isSelected =
                        clip.id === selectedClipId ||
                        selectedClipIds.includes(clip.id);
                      const leftPx = clip.startTime * zoom;
                      const widthPx = Math.max(14, clip.duration * zoom);
                      const asset =
                        'mediaId' in clip ? assetMap.get(clip.mediaId) : undefined;

                      let colorClasses =
                        'bg-[#1f3b4d] border-[#2d5873] text-white';
                      if (clip.trackType === 'video' && clip.isCompound) {
                        colorClasses =
                          'bg-[#2a234d] border-[#5b48a8] text-[#ede9fe]';
                      } else if (clip.trackType === 'audio') {
                        colorClasses =
                          'bg-[#1e3a32] border-[#2a5c4d] text-[#d5f5eb]';
                      } else if (clip.trackType === 'text') {
                        colorClasses =
                          'bg-[#3b294d] border-[#5b3d7a] text-[#f3e8ff]';
                      } else if (clip.trackType === 'captions') {
                        colorClasses =
                          'bg-[#283056] border-[#45518f] text-[#e0e7ff]';
                      } else if (clip.trackType === 'graphics') {
                        colorClasses =
                          'bg-[#13383c] border-[#00d4c6]/50 text-[#ccfbf1]';
                      }

                      return (
                        <div
                          key={clip.id}
                          style={{ left: leftPx, width: widthPx }}
                          onPointerDown={(e) =>
                            handleClipMovePointerDown(e, clip)
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                          }}
                          className={`group absolute top-0.5 bottom-0.5 rounded-md border overflow-hidden flex items-center cursor-grab active:cursor-grabbing transition-shadow ${colorClasses} ${
                            isSelected
                              ? 'ring-2 ring-[#00d4c6] border-[#00d4c6] z-10'
                              : 'hover:brightness-110'
                          }`}
                        >
                          {clip.trackType === 'video' && asset?.thumbnailUrl && (
                            <div
                              className="h-full w-11 shrink-0 bg-cover bg-center opacity-80 border-r border-black/30 pointer-events-none"
                              style={{
                                backgroundImage: `url(${asset.thumbnailUrl})`,
                              }}
                            />
                          )}

                          <div className="px-2 min-w-0 flex-1 flex items-center gap-1.5 pointer-events-none">
                            {clip.trackType === 'video' && clip.isCompound && (
                              <Package className="w-3 h-3 text-[#c4b5fd] shrink-0" />
                            )}
                            <span className="text-[11px] font-medium truncate">
                              {clip.name}
                            </span>
                            {clip.trackType === 'video' && clip.isCompound && (
                              <span
                                className={`text-[9px] font-mono px-1 rounded shrink-0 ${
                                  clip.renderedMediaId
                                    ? 'bg-[#00d4c6]/20 text-[#00d4c6]'
                                    : 'bg-black/40 text-[#c4b5fd]'
                                }`}
                              >
                                {clip.renderedMediaId ? 'Rendered' : 'Compound'}
                              </span>
                            )}
                            {clip.trackType === 'video' && clip.speed !== 1 && (
                              <span className="text-[9px] font-mono px-1 rounded bg-black/40 text-[#00d4c6]">
                                {clip.speed}x
                              </span>
                            )}
                          </div>

                          <div
                            onPointerDown={(e) =>
                              handleTrimPointerDown(e, clip, 'left')
                            }
                            title="Drag to trim start"
                            className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize bg-white/0 hover:bg-[#00d4c6]/80 transition-colors"
                          />

                          <div
                            onPointerDown={(e) =>
                              handleTrimPointerDown(e, clip, 'right')
                            }
                            title="Drag to trim end"
                            className="absolute right-0 top-0 bottom-0 w-2 cursor-ew-resize bg-white/0 hover:bg-[#00d4c6]/80 transition-colors"
                          />
                        </div>
                      );
                    })}
                  </div>
                );
              })}

              {/* Marquee Selection Box */}
              {marquee && (
                <div
                  style={{
                    left: marquee.left,
                    top: marquee.top,
                    width: marquee.width,
                    height: marquee.height,
                  }}
                  className="absolute border border-[#00d4c6] bg-[#00d4c6]/15 rounded-xs pointer-events-none z-30"
                />
              )}

              {/* Playhead */}
              <div
                style={{ left: playhead * zoom }}
                className="absolute top-0 bottom-0 w-px bg-[#00d4c6] z-20 pointer-events-none"
              >
                <div
                  onPointerDown={handleRulerPointerDown}
                  className="w-3 h-3 -ml-[5.5px] -mt-2 bg-[#00d4c6] rounded-b-sm pointer-events-auto cursor-ew-resize shadow"
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
