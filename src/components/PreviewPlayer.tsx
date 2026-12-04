import { ChevronLeft, ChevronRight, Film, Pause, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AudioClip,
  GraphicClip,
  MediaAsset,
  ProjectSettings,
  TextClip,
  TimelineClip,
  VideoClip,
} from '../types/editor';
import { evaluateCaptionAnimation } from '../utils/captions';
import {
  renderGraphicToCanvas,
  type MediaElementSource,
} from '../utils/graphicsRenderer';
import { formatAspectRatio } from '../utils/projectConfig';
import {
  getGraphicSfxTriggerOffsets,
  loadSfxAudioBuffer,
  playOneShotSfx,
} from '../utils/sfx';
import { clamp, formatTimecode } from '../utils/time';
import { computeAudioClipGain, findActiveClipsAtTime, flattenCompoundClips } from '../utils/timeline';

interface PreviewPlayerProps {
  clips: TimelineClip[];
  mediaAssets: MediaAsset[];
  projectSettings: ProjectSettings;
  playhead: number;
  projectDuration: number;
  isPlaying: boolean;
  renderedTimelineUrl?: string | null;
  selectedClipId: string | null;
  onSelectClip: (id: string | null) => void;
  onTogglePlay: () => void;
  onStepFrame: (dir: -1 | 1) => void;
  onUpdateClip: (
    id: string,
    patch: Partial<TimelineClip>,
    recordHistory?: boolean
  ) => void;
  onPushHistory: (snapshot: TimelineClip[]) => void;
}

let sharedAudioCtx: AudioContext | null = null;
function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioContext();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function VideoLayer({
  clip,
  asset,
  playhead,
  isPlaying,
  isSelected,
  previewQuality,
  onPointerDown,
}: {
  clip: VideoClip;
  asset: MediaAsset;
  playhead: number;
  isPlaying: boolean;
  isSelected: boolean;
  previewQuality: number;
  onPointerDown: (e: React.PointerEvent) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const gainRef = useRef<GainNode | null>(null);
  const lastSeekAtRef = useRef<number>(0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || clip.mediaType !== 'video') return;
    const ctx = getAudioContext();
    if (!ctx || gainRef.current) return;

    try {
      const source = ctx.createMediaElementSource(video);
      const gainNode = ctx.createGain();
      source.connect(gainNode);
      gainNode.connect(ctx.destination);
      gainRef.current = gainNode;
    } catch {
      // Fallback if element already has a source node
    }
  }, [asset.id, clip.mediaType]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || clip.mediaType !== 'video') return;

    const expectedTime =
      clip.sourceStart + (playhead - clip.startTime) * clip.speed;
    video.playbackRate = clip.speed;

    if (gainRef.current) {
      gainRef.current.gain.value = clamp(clip.volume, 0, 10);
      video.volume = 1;
      video.muted = clip.volume <= 0;
    } else {
      video.volume = clamp(clip.volume, 0, 1);
      video.muted = clip.volume <= 0;
    }

    const syncCurrentTime = () => {
      if (video.readyState < 1 || video.seeking) return;
      const drift = Math.abs(video.currentTime - expectedTime);
      const now = performance.now();
      const shouldSeek = isPlaying
        ? drift > 0.55 && now - lastSeekAtRef.current > 650
        : drift > 0.02;
      if (shouldSeek && Number.isFinite(expectedTime) && expectedTime >= 0) {
        lastSeekAtRef.current = now;
        video.currentTime = expectedTime;
      }
    };

    syncCurrentTime();

    const onLoadedData = () => {
      syncCurrentTime();
      if (isPlaying && video.paused) {
        getAudioContext();
        video.play().catch(() => {});
      }
    };
    video.addEventListener('loadeddata', onLoadedData);

    if (isPlaying) {
      getAudioContext();
      if (video.paused && video.readyState >= 2) {
        video.play().catch(() => {});
      }
    } else if (!video.paused) {
      video.pause();
    }

    return () => {
      video.removeEventListener('loadeddata', onLoadedData);
    };
  }, [clip, playhead, isPlaying]);

  return (
    <div
      onPointerDown={onPointerDown}
      className={`absolute inset-0 w-full h-full flex items-center justify-center cursor-move ${
        isSelected ? 'ring-1 ring-inset ring-[#00d4c6]/60' : ''
      }`}
      style={{
        transform: `translate(${clip.x}%, ${clip.y}%) scale(${clip.scale}) rotate(${clip.rotate}deg)`,
        clipPath:
          clip.cropTop > 0 ||
          clip.cropRight > 0 ||
          clip.cropBottom > 0 ||
          clip.cropLeft > 0
            ? `inset(${clip.cropTop}% ${clip.cropRight}% ${clip.cropBottom}% ${clip.cropLeft}%)`
            : undefined,
        filter:
          clip.brightness !== 1 || clip.contrast !== 1
            ? `brightness(${clip.brightness}) contrast(${clip.contrast})`
            : undefined,
      }}
    >
      {clip.mediaType === 'video' ? (
        <video
          key={asset.id}
          ref={videoRef}
          src={asset.url}
          preload="auto"
          playsInline
          style={
            previewQuality < 1
              ? {
                  width: `${previewQuality * 100}%`,
                  height: `${previewQuality * 100}%`,
                  transform: `scale(${1 / previewQuality})`,
                  transformOrigin: 'center',
                }
              : undefined
          }
          className="w-full h-full object-contain pointer-events-none"
        />
      ) : (
        <img
          src={asset.url}
          alt={clip.name}
          className="w-full h-full object-contain pointer-events-none"
        />
      )}
    </div>
  );
}

function AudioLayer({
  clip,
  asset,
  playhead,
  isPlaying,
}: {
  clip: AudioClip;
  asset: MediaAsset;
  playhead: number;
  isPlaying: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const gainRef = useRef<GainNode | null>(null);
  const lastSeekAtRef = useRef<number>(0);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const ctx = getAudioContext();
    if (!ctx || gainRef.current) return;

    try {
      const source = ctx.createMediaElementSource(audio);
      const gainNode = ctx.createGain();
      source.connect(gainNode);
      gainNode.connect(ctx.destination);
      gainRef.current = gainNode;
    } catch {
      // Fallback
    }
  }, [asset.id]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const expectedTime = clip.sourceStart + (playhead - clip.startTime);
    const gain = computeAudioClipGain(clip, playhead);

    if (gainRef.current) {
      gainRef.current.gain.value = clamp(gain, 0, 10);
      audio.volume = 1;
      audio.muted = gain <= 0;
    } else {
      audio.volume = clamp(gain, 0, 1);
      audio.muted = gain <= 0;
    }

    if (!audio.seeking) {
      const drift = Math.abs(audio.currentTime - expectedTime);
      const now = performance.now();
      const shouldSeek = isPlaying
        ? drift > 0.55 && now - lastSeekAtRef.current > 650
        : drift > 0.02;
      if (shouldSeek && Number.isFinite(expectedTime) && expectedTime >= 0) {
        lastSeekAtRef.current = now;
        audio.currentTime = expectedTime;
      }
    }

    if (isPlaying) {
      getAudioContext();
      if (audio.paused) audio.play().catch(() => {});
    } else if (!audio.paused) {
      audio.pause();
    }
  }, [clip, playhead, isPlaying]);

  return <audio key={asset.id} ref={audioRef} src={asset.url} className="hidden" />;
}

function GraphicLayer({
  clip,
  stageW,
  stageH,
  previewQuality,
  playhead,
  isSelected,
  mediaAssets,
  onPointerDown,
}: {
  clip: GraphicClip;
  stageW: number;
  stageH: number;
  previewQuality: number;
  playhead: number;
  isSelected: boolean;
  mediaAssets: MediaAsset[];
  onPointerDown: (e: React.PointerEvent) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const mediaCacheRef = useRef<Map<string, MediaElementSource>>(new Map());

  useEffect(() => {
    const cache = mediaCacheRef.current;
    const neededIds = new Set(
      clip.layers
        .map((l) => l.mediaId)
        .filter((id): id is string => Boolean(id))
    );
    for (const id of neededIds) {
      if (cache.has(id)) continue;
      const asset = mediaAssets.find((a) => a.id === id);
      if (!asset) continue;
      if (asset.type === 'image') {
        const img = new Image();
        img.src = asset.url;
        cache.set(id, img);
      } else if (asset.type === 'video') {
        const vid = document.createElement('video');
        vid.src = asset.url;
        vid.muted = true;
        vid.playsInline = true;
        vid.preload = 'auto';
        cache.set(id, vid);
      }
    }
  }, [clip.layers, mediaAssets]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = Math.max(1, Math.floor(stageW * previewQuality));
    const h = Math.max(1, Math.floor(stageH * previewQuality));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    ctx.clearRect(0, 0, w, h);
    renderGraphicToCanvas({
      ctx,
      width: w,
      height: h,
      time: playhead,
      clip,
      mediaSources: mediaCacheRef.current,
    });
  }, [clip, playhead, previewQuality, stageW, stageH]);

  return (
    <canvas
      ref={canvasRef}
      onPointerDown={onPointerDown}
      className={`absolute inset-0 w-full h-full cursor-move ${
        isSelected ? 'ring-1 ring-inset ring-[#00d4c6]' : ''
      }`}
    />
  );
}

export function PreviewPlayer({
  clips,
  mediaAssets,
  projectSettings,
  playhead,
  projectDuration,
  isPlaying,
  renderedTimelineUrl,
  selectedClipId,
  onSelectClip,
  onTogglePlay,
  onStepFrame,
  onUpdateClip,
  onPushHistory,
}: PreviewPlayerProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const renderedVideoRef = useRef<HTMLVideoElement>(null);
  const [viewportSize, setViewportSize] = useState({ width: 640, height: 360 });

  useEffect(() => {
    const vid = renderedVideoRef.current;
    if (!vid || !renderedTimelineUrl) return;
    if (vid.readyState >= 1 && !vid.seeking) {
      const drift = Math.abs(vid.currentTime - playhead);
      if (isPlaying ? drift > 0.45 : drift > 0.02) {
        vid.currentTime = Math.max(0, playhead);
      }
    }
    if (isPlaying && vid.paused && vid.readyState >= 2) {
      vid.play().catch(() => {});
    } else if (!isPlaying && !vid.paused) {
      vid.pause();
    }
  }, [renderedTimelineUrl, playhead, isPlaying]);
  const [previewQuality, setPreviewQuality] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('dedits_preview_quality'));
      return [1, 0.5, 0.25, 0.125].includes(saved) ? saved : 1;
    } catch {
      return 1;
    }
  });

  const assetMap = useMemo(() => {
    const map = new Map<string, MediaAsset>();
    for (const a of mediaAssets) map.set(a.id, a);
    return map;
  }, [mediaAssets]);

  const effectiveClips = useMemo(() => flattenCompoundClips(clips), [clips]);

  const activeVideoClips = useMemo(
    () => findActiveClipsAtTime<VideoClip>(effectiveClips, 'video', playhead),
    [effectiveClips, playhead]
  );
  const activeAudioClips = useMemo(
    () => findActiveClipsAtTime<AudioClip>(effectiveClips, 'audio', playhead),
    [effectiveClips, playhead]
  );
  const activeTextClips = useMemo(
    () => [
      ...findActiveClipsAtTime<TextClip>(effectiveClips, 'text', playhead),
      ...findActiveClipsAtTime<TextClip>(effectiveClips, 'captions', playhead),
    ],
    [effectiveClips, playhead]
  );
  const activeGraphicClips = useMemo(
    () => findActiveClipsAtTime<GraphicClip>(effectiveClips, 'graphics', playhead),
    [effectiveClips, playhead]
  );

  // Preload & trigger synced SFX for GraphicClips during playback
  const prevPlayheadRef = useRef<number>(playhead);
  const firedSfxRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const ctx = getAudioContext();
    if (!ctx) return;
    for (const c of effectiveClips) {
      if (c.trackType === 'graphics' && c.sfx?.enabled && c.sfx.sfxFile) {
        void loadSfxAudioBuffer(ctx, c.sfx.sfxFile);
      }
    }
  }, [effectiveClips]);

  useEffect(() => {
    if (!isPlaying) {
      firedSfxRef.current.clear();
      prevPlayheadRef.current = playhead;
      return;
    }

    const prevT = prevPlayheadRef.current;
    if (playhead < prevT - 0.15) {
      firedSfxRef.current.clear();
    }

    const ctx = getAudioContext();
    if (ctx) {
      for (const gClip of activeGraphicClips) {
        if (!gClip.sfx?.enabled || !gClip.sfx.sfxFile) continue;
        const offsets = getGraphicSfxTriggerOffsets(gClip);
        const relNow = playhead - gClip.startTime;
        const relPrev = prevT - gClip.startTime;

        offsets.forEach((off, idx) => {
          const key = `${gClip.id}:${idx}`;
          if (firedSfxRef.current.has(key)) return;
          if (relNow >= off && (relPrev <= off + 0.08 || relNow - off < 0.08)) {
            firedSfxRef.current.add(key);
            void playOneShotSfx(ctx, gClip.sfx!.sfxFile, gClip.sfx!.volume);
          }
        });
      }
    }

    prevPlayheadRef.current = playhead;
  }, [activeGraphicClips, isPlaying, playhead]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          setViewportSize({ width, height });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleGraphicPointerDown = (e: React.PointerEvent, clip: GraphicClip) => {
    e.stopPropagation();
    onSelectClip(clip.id);
    const stage = stageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = clip.transform.x;
    const origY = clip.transform.y;
    const snapshot = clips;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ((ev.clientX - startClientX) / rect.width) * 100;
      const dy = ((ev.clientY - startClientY) / rect.height) * 100;
      if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) moved = true;
      onUpdateClip(
        clip.id,
        {
          transform: {
            ...clip.transform,
            x: Math.round(clamp(origX + dx, -100, 100) * 10) / 10,
            y: Math.round(clamp(origY + dy, -100, 100) * 10) / 10,
          },
        },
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

  const handleTextPointerDown = (e: React.PointerEvent, clip: TextClip) => {
    e.stopPropagation();
    onSelectClip(clip.id);
    const stage = stageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = clip.x;
    const origY = clip.y;
    const snapshot = clips;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ((ev.clientX - startClientX) / rect.width) * 100;
      const dy = ((ev.clientY - startClientY) / rect.height) * 100;
      if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) moved = true;
      onUpdateClip(
        clip.id,
        {
          x: Math.round(clamp(origX + dx, -48, 48) * 10) / 10,
          y: Math.round(clamp(origY + dy, -48, 48) * 10) / 10,
        },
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

  const handleMediaPointerDown = (e: React.PointerEvent, clip: VideoClip) => {
    e.stopPropagation();
    onSelectClip(clip.id);
    const stage = stageRef.current;
    if (!stage) return;

    const rect = stage.getBoundingClientRect();
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const origX = clip.x;
    const origY = clip.y;
    const snapshot = clips;
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ((ev.clientX - startClientX) / rect.width) * 100;
      const dy = ((ev.clientY - startClientY) / rect.height) * 100;
      if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) moved = true;
      onUpdateClip(
        clip.id,
        {
          x: Math.round(clamp(origX + dx, -100, 100) * 10) / 10,
          y: Math.round(clamp(origY + dy, -100, 100) * 10) / 10,
        },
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

  const targetRatio =
    projectSettings.width / Math.max(1, projectSettings.height);
  const availW = Math.max(120, viewportSize.width - 24);
  const availH = Math.max(120, viewportSize.height - 24);
  let stageW = availW;
  let stageH = stageW / targetRatio;
  if (stageH > availH) {
    stageH = availH;
    stageW = stageH * targetRatio;
  }

  const fontScale = stageH / 720;
  const aspectLabel =
    projectSettings.aspectRatioPreset === 'custom'
      ? formatAspectRatio(projectSettings.width, projectSettings.height)
      : projectSettings.aspectRatioPreset;

  const stageBgStyle: React.CSSProperties =
    projectSettings.previewBackground === 'checkerboard'
      ? {
          backgroundColor: '#1b1d24',
          backgroundImage:
            'linear-gradient(45deg, #262932 25%, transparent 25%), linear-gradient(-45deg, #262932 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #262932 75%), linear-gradient(-45deg, transparent 75%, #262932 75%)',
          backgroundSize: '20px 20px',
          backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
        }
      : {
          backgroundColor:
            projectSettings.previewBackground === 'custom'
              ? projectSettings.previewBackgroundColor
              : '#000000',
        };

  return (
    <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0e0f12] select-none">
      {/* Preview Viewport */}
      <div
        ref={viewportRef}
        className="flex-1 min-h-0 p-3 flex items-center justify-center overflow-hidden"
        onClick={() => onSelectClip(null)}
      >
        <div
          ref={stageRef}
          className="relative rounded-lg overflow-hidden border border-[#262932] shadow-2xl flex items-center justify-center shrink-0"
          style={{
            width: Math.floor(stageW),
            height: Math.floor(stageH),
            ...stageBgStyle,
          }}
        >
          {renderedTimelineUrl ? (
            <>
              <video
                ref={renderedVideoRef}
                src={renderedTimelineUrl}
                playsInline
                preload="auto"
                className="w-full h-full object-contain pointer-events-none"
              />
              <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/70 border border-[#00d4c6]/40 text-[10px] font-mono text-[#00d4c6] pointer-events-none">
                Pre-rendered
              </span>
            </>
          ) : activeVideoClips.length > 0 ? (
            activeVideoClips.map((vClip) => {
              const asset = assetMap.get(vClip.mediaId);
              if (!asset) return null;
              return (
                <VideoLayer
                  key={`${vClip.trackIndex ?? 0}-${vClip.mediaId}`}
                  clip={vClip}
                  asset={asset}
                  playhead={playhead}
                  isPlaying={isPlaying}
                  isSelected={selectedClipId === vClip.id}
                  previewQuality={previewQuality}
                  onPointerDown={(e) => handleMediaPointerDown(e, vClip)}
                />
              );
            })
          ) : (
            <div className="flex flex-col items-center justify-center gap-2 text-[#525866] px-4 text-center">
              <Film className="w-10 h-10 stroke-[1.5]" />
              <p className="text-xs">
                {clips.length === 0
                  ? 'Import media and drag it to the timeline to preview'
                  : 'No video clip at playhead'}
              </p>
            </div>
          )}

          {/* Audio, Graphics & Text Overlay Layers (disabled when playing pre-rendered timeline) */}
          {!renderedTimelineUrl &&
            activeAudioClips.map((aClip) => {
            const asset = assetMap.get(aClip.mediaId);
            if (!asset) return null;
            return (
              <AudioLayer
                key={`${aClip.trackIndex ?? 0}-${aClip.mediaId}`}
                clip={aClip}
                asset={asset}
                playhead={playhead}
                isPlaying={isPlaying}
              />
            );
          })}

          {!renderedTimelineUrl &&
            activeGraphicClips.map((gClip) => (
            <GraphicLayer
              key={gClip.id}
              clip={gClip}
              stageW={stageW}
              stageH={stageH}
              previewQuality={previewQuality}
              playhead={playhead}
              isSelected={selectedClipId === gClip.id}
              mediaAssets={mediaAssets}
              onPointerDown={(e) => handleGraphicPointerDown(e, gClip)}
            />
          ))}

          {!renderedTimelineUrl &&
            activeTextClips.map((tClip) => {
            const anim = evaluateCaptionAnimation(tClip, playhead);
            const scaledFont = Math.max(10, tClip.fontSize * fontScale);
            const outlineW = (tClip.outlineWidth ?? 0) * fontScale;
            const outlineCol = tClip.outlineColor ?? '#000000';
            const shadowBlur = (tClip.shadowBlur ?? 6) * fontScale;
            const shadowCol = tClip.shadowColor ?? 'rgba(0,0,0,0.85)';
            const bgAlpha = tClip.bgOpacity ?? (anim.hasBackground ? 0.78 : 0);
            const bgHex = tClip.bgColor ?? '#000000';
            const highlightCol = tClip.highlightColor ?? '#fde047';

            const hexToRgba = (hex: string, alpha: number) => {
              const clean = hex.replace('#', '');
              const r = parseInt(clean.slice(0, 2) || '00', 16);
              const g = parseInt(clean.slice(2, 4) || '00', 16);
              const b = parseInt(clean.slice(4, 6) || '00', 16);
              return `rgba(${r}, ${g}, ${b}, ${alpha})`;
            };

            const tokens = (tClip.text || 'Text').split(/\s+/).filter(Boolean);

            return (
              <div
                key={tClip.id}
                onPointerDown={(e) => handleTextPointerDown(e, tClip)}
                style={{
                  left: `calc(50% + ${tClip.x}%)`,
                  top: `calc(50% + ${tClip.y}%)`,
                  transform: `translate(-50%, calc(-50% + ${anim.translateY * fontScale}px)) scale(${anim.scale})`,
                  opacity: anim.opacity,
                  fontSize: `${scaledFont}px`,
                  color: tClip.color,
                  fontFamily: tClip.fontFamily,
                  fontWeight: tClip.bold === false ? 400 : 700,
                  backgroundColor:
                    bgAlpha > 0 ? hexToRgba(bgHex, bgAlpha) : undefined,
                  padding:
                    bgAlpha > 0
                      ? `${Math.max(3, 6 * fontScale)}px ${Math.max(8, 14 * fontScale)}px`
                      : undefined,
                  borderRadius: bgAlpha > 0 ? `${Math.max(6, 10 * fontScale)}px` : undefined,
                  WebkitTextStroke:
                    outlineW > 0 ? `${outlineW * 2}px ${outlineCol}` : undefined,
                  paintOrder: outlineW > 0 ? 'stroke fill' : undefined,
                  textShadow: anim.isNeon
                    ? `0 0 ${10 * fontScale}px ${tClip.color}, 0 0 ${22 * fontScale}px ${tClip.color}`
                    : shadowBlur > 0
                      ? `0 ${Math.max(1, 2 * fontScale)}px ${shadowBlur}px ${shadowCol}`
                      : 'none',
                }}
                className={`absolute whitespace-pre-wrap text-center leading-tight cursor-move rounded ${
                  selectedClipId === tClip.id
                    ? 'ring-1 ring-[#00d4c6]'
                    : 'hover:ring-1 hover:ring-white/40'
                }`}
              >
                {anim.isHighlightTemplate ? (
                  <span className="inline-flex flex-wrap items-center justify-center gap-x-[0.28em]">
                    {tokens.map((tok, idx) => {
                      const isActive = idx === anim.activeWordIndex;
                      const isFuture =
                        anim.isSequentialReveal && idx > anim.activeWordIndex;
                      return (
                        <span
                          key={`${tok}-${idx}`}
                          style={{
                            color: isActive ? highlightCol : tClip.color,
                            opacity: isFuture ? 0.18 : 1,
                            transform: isActive ? 'scale(1.08)' : 'scale(1)',
                            display: 'inline-block',
                          }}
                        >
                          {tok}
                        </span>
                      );
                    })}
                  </span>
                ) : (
                  tClip.text || 'Text'
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Transport Controls Bar */}
      <div className="h-10 shrink-0 px-4 border-t border-[#1e212a] bg-[#121419] flex items-center justify-between text-xs">
        <div className="font-mono text-[11px] tabular-nums flex items-center gap-1.5">
          <span className="text-[#00d4c6] font-medium">
            {formatTimecode(playhead, projectSettings.fps)}
          </span>
          <span className="text-[#525866]">/</span>
          <span className="text-[#8c92a0]">
            {formatTimecode(projectDuration, projectSettings.fps)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onStepFrame(-1)}
            title="Previous frame"
            className="p-1.5 rounded-md text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onTogglePlay}
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            className="w-8 h-8 rounded-full bg-[#e8eaed] hover:bg-white text-[#0e0f12] flex items-center justify-center transition-colors cursor-pointer"
          >
            {isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => onStepFrame(1)}
            title="Next frame"
            className="p-1.5 rounded-md text-[#b0b5c0] hover:text-white hover:bg-[#1e2028] transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-2.5 text-[11px] text-[#6d7382] font-mono">
          <label className="flex items-center gap-1.5 text-[10px] text-[#9aa0ad]">
            <span>Preview</span>
            <select
              value={previewQuality}
              onChange={(e) => {
                const q = Number(e.target.value);
                setPreviewQuality(q);
                try {
                  localStorage.setItem('dedits_preview_quality', String(q));
                } catch {
                  // Ignore storage errors
                }
              }}
              aria-label="Preview quality"
              className="bg-[#1e2028] border border-[#2a2d36] hover:border-[#00d4c6]/60 rounded px-1.5 py-0.5 text-[11px] text-white outline-none cursor-pointer"
            >
              <option value={1}>Full</option>
              <option value={0.5}>1/2</option>
              <option value={0.25}>1/4</option>
              <option value={0.125}>1/8</option>
            </select>
          </label>
          <span>
            {projectSettings.width}×{projectSettings.height} · {aspectLabel} ·{' '}
            {projectSettings.fps}fps
          </span>
        </div>
      </div>
    </section>
  );
}
