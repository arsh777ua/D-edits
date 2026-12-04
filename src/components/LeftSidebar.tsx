import {
  Captions,
  Check,
  Download,
  FileText,
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Music,
  Plus,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import type {
  CaptionSegment,
  CaptionTemplateId,
  CaptionWord,
  GraphicPreset,
  MediaAsset,
  SidebarTab,
  TextClip,
  TimelineClip,
} from '../types/editor';
import { renderTimelineAudioToWav } from '../utils/timelineAudio';
import { getProjectDuration } from '../utils/timeline';
import { AssetsLibraryPanel } from './AssetsLibraryPanel';
import { GraphicsLibraryPanel } from './GraphicsLibraryPanel';
import {
  CAPTION_TEMPLATES,
  formatCaptionChunks,
  type FormattedCaptionChunk,
} from '../utils/captions';
import { formatDuration } from '../utils/time';

interface LeftSidebarProps {
  activeTab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  mediaAssets: MediaAsset[];
  clips?: TimelineClip[];
  importStatus?: string | null;
  onImportFiles: (files: FileList | File[]) => Promise<MediaAsset[]> | void;
  onAddMediaToTimeline: (asset: MediaAsset) => void;
  onRemoveMedia: (assetId: string) => void;
  onAddTextClip: (preset?: Partial<TextClip>) => void;
  customPresets?: GraphicPreset[];
  onAddGraphic?: (preset: GraphicPreset) => void;
  onDuplicatePreset?: (preset: GraphicPreset) => void;
  onDeletePreset?: (presetId: string) => void;
  onAddCaptionClips?: (
    segments: Array<{
      start: number;
      end: number;
      text: string;
      words?: CaptionWord[];
    }>,
    style: {
      fontSize: number;
      color: string;
      y: number;
      fontFamily?: string;
      captionTemplate?: CaptionTemplateId;
      highlightColor?: string;
      bgColor?: string;
      bgOpacity?: number;
      outlineWidth?: number;
    }
  ) => void;
  onSeekTo?: (time: number) => void;
  fillContainer?: boolean;
}

const TEXT_PRESETS: Array<{
  label: string;
  preview: string;
  preset: Partial<TextClip>;
}> = [
  {
    label: 'Default Text',
    preview: 'Add text',
    preset: { text: 'Your Text Here', fontSize: 42, color: '#ffffff', y: 0 },
  },
  {
    label: 'Bold Title',
    preview: 'TITLE',
    preset: { text: 'MAIN TITLE', fontSize: 64, color: '#ffffff', y: -5 },
  },
  {
    label: 'Lower Third',
    preview: 'Subtitle',
    preset: { text: 'Speaker Name', fontSize: 32, color: '#00d4c6', y: 32 },
  },
  {
    label: 'Caption',
    preview: 'Caption line',
    preset: { text: 'Caption text goes here', fontSize: 28, color: '#fde047', y: 35 },
  },
];

export function LeftSidebar({
  activeTab,
  onTabChange,
  mediaAssets,
  clips = [],
  importStatus,
  onImportFiles,
  onAddMediaToTimeline,
  onRemoveMedia,
  onAddTextClip,
  customPresets = [],
  onAddGraphic,
  onDuplicatePreset,
  onDeletePreset,
  onAddCaptionClips,
  onSeekTo,
  fillContainer = false,
}: LeftSidebarProps) {
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Auto-captions state
  const [captionMode, setCaptionMode] = useState<'hinglish' | 'english'>('hinglish');
  const [captionTemplate, setCaptionTemplate] =
    useState<CaptionTemplateId>('none');
  const [captionColor, setCaptionColor] = useState('#ffffff');
  const [captionHighlightColor, setCaptionHighlightColor] = useState('#fde047');
  const [captionBgColor, setCaptionBgColor] = useState('#000000');
  const [captionBgOpacity, setCaptionBgOpacity] = useState(0);
  const [captionOutlineWidth, setCaptionOutlineWidth] = useState(0);
  const [captionFontSize, setCaptionFontSize] = useState(38);
  const [captionY, setCaptionY] = useState(32);
  const [captionLines, setCaptionLines] = useState(1);
  const [captionMaxChars, setCaptionMaxChars] = useState(8);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [captionError, setCaptionError] = useState<string | null>(null);
  const [rawTranscriptSegments, setRawTranscriptSegments] = useState<
    CaptionSegment[]
  >([]);
  const [captionMeta, setCaptionMeta] = useState<string | null>(null);
  const [selectedSourceIds, setSelectedSourceIds] = useState<string[] | null>(
    null
  );
  const [captionsAdded, setCaptionsAdded] = useState(false);

  const handleSelectCaptionTemplate = (tplId: CaptionTemplateId) => {
    setCaptionTemplate(tplId);
    const meta = CAPTION_TEMPLATES.find((t) => t.id === tplId);
    if (meta) {
      setCaptionColor(meta.defaultColor);
      setCaptionHighlightColor(meta.defaultHighlightColor);
      setCaptionBgColor(meta.defaultBgColor);
      setCaptionBgOpacity(meta.defaultBgOpacity);
      setCaptionOutlineWidth(meta.defaultOutlineWidth);
    }
  };

  const visualAssets = mediaAssets.filter(
    (a) => a.type === 'video' || a.type === 'image'
  );
  const audioAssets = mediaAssets.filter((a) => a.type === 'audio');
  const timelineAudioClips = useMemo(
    () =>
      clips
        .filter(
          (c) =>
            c.trackType === 'audio' ||
            (c.trackType === 'video' && c.mediaType === 'video')
        )
        .sort((a, b) => a.startTime - b.startTime),
    [clips]
  );

  const effectiveSelectedIds = useMemo(() => {
    const validIds = new Set(timelineAudioClips.map((c) => c.id));
    if (selectedSourceIds === null) {
      return timelineAudioClips.map((c) => c.id);
    }
    return selectedSourceIds.filter((id) => validIds.has(id));
  }, [selectedSourceIds, timelineAudioClips]);

  const selectedSourceClips = useMemo(() => {
    const selectedSet = new Set(effectiveSelectedIds);
    return timelineAudioClips.filter((c) => selectedSet.has(c.id));
  }, [effectiveSelectedIds, timelineAudioClips]);

  const selectedAudioDuration = getProjectDuration(selectedSourceClips);

  const formattedCaptions: FormattedCaptionChunk[] = useMemo(
    () =>
      formatCaptionChunks(
        rawTranscriptSegments,
        captionLines,
        captionMaxChars,
        captionTemplate
      ),
    [rawTranscriptSegments, captionLines, captionMaxChars, captionTemplate]
  );

  const toggleSourceClip = (clipId: string) => {
    setSelectedSourceIds(() => {
      const current = new Set(effectiveSelectedIds);
      if (current.has(clipId)) {
        current.delete(clipId);
      } else {
        current.add(clipId);
      }
      return Array.from(current);
    });
  };

  const handleTranscribe = async () => {
    if (selectedSourceClips.length === 0) return;
    setIsTranscribing(true);
    setCaptionError(null);
    setCaptionMeta(null);
    setCaptionsAdded(false);

    try {
      const timelineWav = await renderTimelineAudioToWav(
        selectedSourceClips,
        mediaAssets
      );
      if (!timelineWav) {
        throw new Error('No playable audio found in the selected clips.');
      }

      const form = new FormData();
      form.append('file', timelineWav);
      form.append('mode', captionMode);

      const res = await fetch('/api/transcribe', {
        method: 'POST',
        body: form,
      });

      if (!res.ok) {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `Server error (${res.status})`);
      }

      const data = (await res.json()) as {
        segments: CaptionSegment[];
        device?: string;
        model?: string;
      };

      const rawSegs = data.segments ?? [];
      setRawTranscriptSegments(rawSegs);
      setCaptionMeta(
        `${rawSegs.length} segment${rawSegs.length === 1 ? '' : 's'} · ${data.device?.toUpperCase() || 'LOCAL'}`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Failed to connect to caption server';
      setCaptionError(
        msg.includes('Failed to fetch') || msg.includes('NetworkError')
          ? 'Caption server not running. Launch via start.bat or run: python server/caption_server.py'
          : msg
      );
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleAddCaptionsToTimeline = () => {
    if (formattedCaptions.length === 0 || !onAddCaptionClips) return;
    onAddCaptionClips(formattedCaptions, {
      fontSize: captionFontSize,
      color: captionColor,
      y: captionY,
      captionTemplate,
      highlightColor: captionHighlightColor,
      bgColor: captionBgColor,
      bgOpacity: captionBgOpacity,
      outlineWidth: captionOutlineWidth,
    });
    setCaptionsAdded(true);
  };

  const handleDownloadSrt = () => {
    if (formattedCaptions.length === 0) return;
    const fmt = (sec: number) => {
      const ms = Math.max(0, Math.round(sec * 1000));
      const h = Math.floor(ms / 3600000);
      const m = Math.floor((ms % 3600000) / 60000);
      const s = Math.floor((ms % 60000) / 1000);
      const rem = ms % 1000;
      return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(rem).padStart(3, '0')}`;
    };
    const srt = formattedCaptions
      .map((seg, i) => `${i + 1}\n${fmt(seg.start)} --> ${fmt(seg.end)}\n${seg.text}\n`)
      .join('\n');
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `captions_${captionMode}.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDragStart = (e: React.DragEvent, asset: MediaAsset) => {
    e.dataTransfer.setData('application/x-cutlite-media', asset.id);
    e.dataTransfer.effectAllowed = 'copy';
  };

  const handleDropFiles = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onImportFiles(e.dataTransfer.files);
    }
  };

  return (
    <aside
      className={`flex h-full bg-[#16181d] ${
        fillContainer ? 'w-full' : 'shrink-0 border-r border-[#262932]'
      }`}
    >
      {/* Icon Rail */}
      <nav
        aria-label="Editor tools"
        className="w-14 bg-[#121419] border-r border-[#262932] flex flex-col items-center py-2.5 gap-1.5"
      >
        {(
          [
            { id: 'media', label: 'Media', icon: Film },
            { id: 'graphics', label: 'Graphics', icon: Sparkles },
            { id: 'text', label: 'Text', icon: Type },
            { id: 'captions', label: 'Captions', icon: Captions },
            { id: 'audio', label: 'Audio', icon: Music },
            { id: 'assets', label: 'Assets', icon: FolderOpen },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onTabChange(id)}
              title={label}
              className={`w-11 py-2 rounded-lg flex flex-col items-center gap-1 text-[10px] font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-[#00d4c6]/15 text-[#00d4c6]'
                  : 'text-[#8c92a0] hover:text-white hover:bg-[#1e2028]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Panel Content */}
      <div
        className={`${
          fillContainer ? 'flex-1 min-w-0' : 'w-64 lg:w-72'
        } flex flex-col h-full overflow-hidden`}
      >
        {activeTab === 'media' && (
          <div
            className="flex flex-col h-full p-3 gap-3"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setIsDraggingOver(true);
              }
            }}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={handleDropFiles}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9aa0ad]">
                Media Library
              </h2>
              <button
                type="button"
                onClick={() => mediaInputRef.current?.click()}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#232630] hover:bg-[#2d313d] text-xs font-medium text-white transition-colors cursor-pointer"
                title="Import video or image files"
              >
                <Upload className="w-3.5 h-3.5 text-[#00d4c6]" />
                <span>Import</span>
              </button>
              <input
                ref={mediaInputRef}
                type="file"
                multiple
                accept=".mp4,.mov,.webm,.png,.jpg,.jpeg,.webp,video/*,image/*"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) onImportFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>

            {importStatus && (
              <div className="flex items-center gap-2 px-2.5 py-2 rounded-lg bg-[#00d4c6]/10 border border-[#00d4c6]/30 text-[11px] text-[#00d4c6]">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="truncate">{importStatus}</span>
              </div>
            )}

            {visualAssets.length === 0 ? (
              <button
                type="button"
                onClick={() => mediaInputRef.current?.click()}
                className={`flex-1 border-2 border-dashed rounded-xl flex flex-col items-center justify-center p-5 text-center gap-2 transition-colors cursor-pointer ${
                  isDraggingOver
                    ? 'border-[#00d4c6] bg-[#00d4c6]/10'
                    : 'border-[#2c303a] hover:border-[#3d4250] bg-[#1a1c23]/60'
                }`}
              >
                <div className="w-10 h-10 rounded-full bg-[#232630] flex items-center justify-center text-[#00d4c6]">
                  <Upload className="w-5 h-5" />
                </div>
                <p className="text-xs font-medium text-white">
                  Import Videos or Images
                </p>
                <p className="text-[11px] text-[#7e8494]">
                  Drop MP4, MOV, PNG, or JPG here, or click to browse
                </p>
              </button>
            ) : (
              <div
                className={`flex-1 overflow-y-auto custom-scrollbar pr-1 grid grid-cols-2 gap-2 content-start ${
                  isDraggingOver ? 'ring-2 ring-[#00d4c6] rounded-lg' : ''
                }`}
              >
                {visualAssets.map((asset) => (
                  <div
                    key={asset.id}
                    draggable
                    onDragStart={(e) => handleDragStart(e, asset)}
                    onDoubleClick={() => onAddMediaToTimeline(asset)}
                    title={`${asset.name} — Drag to timeline or click +`}
                    className="group relative rounded-lg overflow-hidden bg-[#1e2028] border border-[#2a2d36] hover:border-[#00d4c6]/60 transition-colors cursor-grab active:cursor-grabbing"
                  >
                    <div className="aspect-video bg-[#0e0f12] relative overflow-hidden">
                      {asset.thumbnailUrl ? (
                        <img
                          src={asset.thumbnailUrl}
                          alt={asset.name}
                          className="w-full h-full object-cover pointer-events-none"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#555b69]">
                          {asset.type === 'image' ? (
                            <ImageIcon className="w-6 h-6" />
                          ) : (
                            <Film className="w-6 h-6" />
                          )}
                        </div>
                      )}

                      <span className="absolute bottom-1 left-1 px-1 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white">
                        {asset.type === 'image'
                          ? 'IMG'
                          : formatDuration(asset.duration)}
                      </span>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onAddMediaToTimeline(asset);
                        }}
                        title="Add to timeline"
                        className="absolute bottom-1 right-1 w-6 h-6 rounded-md bg-[#00d4c6] text-[#091214] flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onRemoveMedia(asset.id);
                        }}
                        title="Remove from library"
                        className="absolute top-1 right-1 w-5 h-5 rounded bg-black/70 text-[#b0b5c0] hover:text-red-400 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                    <p className="px-1.5 py-1 text-[11px] text-[#d0d4dc] truncate">
                      {asset.name}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {activeTab === 'text' && (
          <div className="flex flex-col h-full p-3 gap-3 overflow-y-auto custom-scrollbar">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9aa0ad]">
                Text Overlays
              </h2>
            </div>

            <button
              type="button"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData(
                  'application/x-cutlite-text',
                  JSON.stringify({})
                );
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => onAddTextClip()}
              title="Click to add at playhead, or drag onto Text track"
              className="w-full py-2.5 px-3 rounded-lg bg-[#00d4c6] hover:bg-[#18e3d5] text-[#091214] font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-grab active:cursor-grabbing"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>Add Text at Playhead</span>
            </button>

            <div className="space-y-2 mt-1">
              <p className="text-[11px] text-[#7e8494]">
                Presets (click or drag to timeline)
              </p>
              <div className="grid grid-cols-1 gap-2">
                {TEXT_PRESETS.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(
                        'application/x-cutlite-text',
                        JSON.stringify(item.preset)
                      );
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onClick={() => onAddTextClip(item.preset)}
                    title={`Click or drag "${item.label}" to timeline`}
                    className="group flex items-center justify-between p-3 rounded-lg bg-[#1e2028] border border-[#2a2d36] hover:border-[#00d4c6]/60 text-left transition-colors cursor-grab active:cursor-grabbing"
                  >
                    <div>
                      <div
                        className="text-sm font-semibold"
                        style={{ color: item.preset.color }}
                      >
                        {item.preview}
                      </div>
                      <div className="text-[11px] text-[#7e8494]">
                        {item.label}
                      </div>
                    </div>
                    <Plus className="w-4 h-4 text-[#8c92a0] group-hover:text-[#00d4c6]" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'captions' && (
          <div className="flex flex-col h-full p-3 gap-3 overflow-y-auto custom-scrollbar">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9aa0ad]">
                Auto Captions
              </h2>
              <span className="text-[10px] font-mono text-[#00d4c6]">
                Whisper AI
              </span>
            </div>

            {/* Language Selector */}
            <div className="space-y-1.5">
              <span className="text-[11px] text-[#9aa0ad] block">Language</span>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { id: 'hinglish', label: 'Hinglish' },
                    { id: 'english', label: 'English' },
                  ] as const
                ).map((lang) => (
                  <button
                    key={lang.id}
                    type="button"
                    onClick={() => setCaptionMode(lang.id)}
                    className={`py-1.5 px-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      captionMode === lang.id
                        ? 'bg-[#00d4c6]/15 border-[#00d4c6] text-[#00d4c6]'
                        : 'bg-[#1e2028] border-[#2a2d36] text-[#b0b5c0] hover:text-white'
                    }`}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Clip Selector */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] text-[#9aa0ad]">
                  Select Clips ({selectedSourceClips.length}/{timelineAudioClips.length})
                </label>
                {timelineAudioClips.length > 0 && (
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => setSelectedSourceIds(null)}
                      className="text-[#00d4c6] hover:underline cursor-pointer"
                    >
                      All
                    </button>
                    <span className="text-[#3a3e4b]">·</span>
                    <button
                      type="button"
                      onClick={() => setSelectedSourceIds([])}
                      className="text-[#8c92a0] hover:text-white cursor-pointer"
                    >
                      None
                    </button>
                  </div>
                )}
              </div>

              {timelineAudioClips.length === 0 ? (
                <p className="text-[11px] text-[#6d7382] p-2.5 rounded-lg bg-[#121419] border border-[#22252e]">
                  Add a video or audio clip to the timeline first.
                </p>
              ) : (
                <div className="max-h-36 overflow-y-auto custom-scrollbar space-y-1 pr-0.5">
                  {timelineAudioClips.map((clip) => {
                    const isChecked = effectiveSelectedIds.includes(clip.id);
                    const trackPrefix = clip.trackType === 'audio' ? 'A' : 'V';
                    const trackBadge = `${trackPrefix}${(clip.trackIndex ?? 0) + 1}`;
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        onClick={() => toggleSourceClip(clip.id)}
                        className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          isChecked
                            ? 'bg-[#00d4c6]/10 border-[#00d4c6]/50 text-white'
                            : 'bg-[#121419] border-[#22252e] text-[#8c92a0] hover:text-white'
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                            isChecked
                              ? 'bg-[#00d4c6] border-[#00d4c6] text-[#091214]'
                              : 'border-[#3a3e4b] bg-transparent'
                          }`}
                        >
                          {isChecked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                        </span>
                        <span className="text-[9px] font-mono px-1 py-0.5 rounded bg-[#1e2028] text-[#00d4c6] shrink-0">
                          {trackBadge}
                        </span>
                        <span className="text-[11px] truncate flex-1">
                          {clip.name}
                        </span>
                        <span className="text-[10px] font-mono text-[#6d7382] shrink-0">
                          {formatDuration(clip.startTime)}–{formatDuration(clip.startTime + clip.duration)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
              {selectedSourceClips.length > 0 && (
                <div className="flex items-center justify-between text-[10px] text-[#6d7382] px-0.5">
                  <span>Selected audio span</span>
                  <span className="font-mono text-[#00d4c6]">
                    {formatDuration(selectedAudioDuration)}
                  </span>
                </div>
              )}
            </div>

            {/* Step 1: Transcribe */}
            <button
              type="button"
              disabled={selectedSourceClips.length === 0 || isTranscribing}
              onClick={() => void handleTranscribe()}
              className="w-full py-2 px-3 rounded-lg bg-[#00d4c6] hover:bg-[#18e3d5] disabled:opacity-40 disabled:pointer-events-none text-[#091214] font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0"
            >
              {isTranscribing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Transcribing...</span>
                </>
              ) : (
                <>
                  <FileText className="w-4 h-4" />
                  <span>
                    Transcribe Selected ({selectedSourceClips.length})
                  </span>
                </>
              )}
            </button>

            {captionError && (
              <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-[11px] text-red-300">
                {captionError}
              </div>
            )}

            {/* Transcript Preview + Step 2: Optional Add Captions */}
            {rawTranscriptSegments.length > 0 && (
              <>
                <div className="flex flex-col gap-1.5 pt-1 border-t border-[#22252e]">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-[#00d4c6] font-medium">
                      Transcript · {captionMeta}
                    </span>
                    <button
                      type="button"
                      onClick={handleDownloadSrt}
                      className="flex items-center gap-1 text-[11px] text-[#b0b5c0] hover:text-white cursor-pointer"
                    >
                      <Download className="w-3 h-3" />
                      <span>.SRT</span>
                    </button>
                  </div>

                  <div className="max-h-40 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
                    {formattedCaptions.map((seg) => (
                      <button
                        key={seg.id}
                        type="button"
                        onClick={() => onSeekTo?.(seg.start)}
                        className="w-full text-left p-2 rounded-lg bg-[#1e2028] hover:border-[#00d4c6]/60 border border-[#2a2d36] transition-colors cursor-pointer"
                      >
                        <div className="text-[10px] font-mono text-[#00d4c6]">
                          {formatDuration(seg.start)} → {formatDuration(seg.end)}
                        </div>
                        <div className="text-xs text-white mt-0.5 leading-snug">
                          {seg.text}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Step 2: Style & Add Captions to Timeline */}
                <div className="space-y-2.5 pt-2 border-t border-[#22252e]">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9aa0ad] block">
                    Add Captions to Timeline
                  </span>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="space-y-1">
                      <span className="text-[10px] text-[#8c92a0] block">Size</span>
                      <select
                        value={captionFontSize}
                        onChange={(e) => setCaptionFontSize(Number(e.target.value))}
                        className="w-full bg-[#1e2028] border border-[#2a2d36] rounded px-1.5 py-1 text-[11px] text-white outline-none"
                      >
                        <option value={28}>Small</option>
                        <option value={34}>Medium</option>
                        <option value={44}>Large</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10px] text-[#8c92a0] block">Pos</span>
                      <select
                        value={captionY}
                        onChange={(e) => setCaptionY(Number(e.target.value))}
                        className="w-full bg-[#1e2028] border border-[#2a2d36] rounded px-1.5 py-1 text-[11px] text-white outline-none"
                      >
                        <option value={34}>Bottom</option>
                        <option value={0}>Center</option>
                        <option value={-34}>Top</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <span className="text-[10px] text-[#8c92a0] block">Color</span>
                      <input
                        type="color"
                        value={captionColor}
                        onChange={(e) => setCaptionColor(e.target.value)}
                        className="w-full h-6.5 rounded border border-[#2a2d36] bg-transparent cursor-pointer"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[11px] text-[#9aa0ad] block">
                      Caption Template
                    </span>
                    <div className="grid grid-cols-1 gap-1.5 max-h-36 overflow-y-auto custom-scrollbar pr-1">
                      {CAPTION_TEMPLATES.map((tpl) => (
                        <button
                          key={tpl.id}
                          type="button"
                          onClick={() => handleSelectCaptionTemplate(tpl.id)}
                          className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                            captionTemplate === tpl.id
                              ? 'bg-[#00d4c6]/15 border-[#00d4c6] text-white'
                              : 'bg-[#1e2028] border-[#2a2d36] text-[#b0b5c0] hover:text-white'
                          }`}
                        >
                          <span className="text-[11px] font-medium truncate">
                            {tpl.name}
                          </span>
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-black/40 text-[#00d4c6] shrink-0">
                            {tpl.badge}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {captionTemplate === 'none' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <label className="text-[10px] text-[#8c92a0] block">
                          Lines
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={6}
                          value={captionLines}
                          onChange={(e) =>
                            setCaptionLines(
                              Math.max(1, Math.min(6, Number(e.target.value) || 1))
                            )
                          }
                          className="w-full bg-[#1e2028] border border-[#2a2d36] focus:border-[#00d4c6] rounded px-2 py-1 text-xs font-mono text-white outline-none"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-[10px] text-[#8c92a0] block">
                          Chars / Line
                        </label>
                        <input
                          type="number"
                          min={4}
                          max={80}
                          value={captionMaxChars}
                          onChange={(e) =>
                            setCaptionMaxChars(
                              Math.max(4, Math.min(80, Number(e.target.value) || 8))
                            )
                          }
                          className="w-full bg-[#1e2028] border border-[#2a2d36] focus:border-[#00d4c6] rounded px-2 py-1 text-xs font-mono text-white outline-none"
                        />
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={formattedCaptions.length === 0 || !onAddCaptionClips}
                    onClick={handleAddCaptionsToTimeline}
                    className="w-full py-2 px-3 rounded-lg bg-[#1e2028] hover:bg-[#262a35] border border-[#00d4c6] text-[#00d4c6] disabled:opacity-40 disabled:pointer-events-none font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>
                      Add {formattedCaptions.length} Caption
                      {formattedCaptions.length === 1 ? '' : 's'} to Timeline
                    </span>
                  </button>

                  {captionsAdded && (
                    <p className="text-[10px] text-[#00d4c6] text-center">
                      Added captions to timeline.
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {activeTab === 'audio' && (
          <div
            className="flex flex-col h-full p-3 gap-3"
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
                setIsDraggingOver(true);
              }
            }}
            onDragLeave={() => setIsDraggingOver(false)}
            onDrop={handleDropFiles}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9aa0ad]">
                Audio
              </h2>
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#232630] hover:bg-[#2d313d] text-xs font-medium text-white transition-colors cursor-pointer"
                title="Import audio files"
              >
                <Upload className="w-3.5 h-3.5 text-[#00d4c6]" />
                <span>Import</span>
              </button>
              <input
                ref={audioInputRef}
                type="file"
                multiple
                accept=".mp3,.wav,.m4a,.aac,.ogg,.flac,audio/*"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) onImportFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>

            {audioAssets.length === 0 ? (
              <button
                type="button"
                onClick={() => audioInputRef.current?.click()}
                className={`flex-1 border-2 border-dashed rounded-xl flex flex-col items-center justify-center p-5 text-center gap-2 transition-colors cursor-pointer ${
                  isDraggingOver
                    ? 'border-[#00d4c6] bg-[#00d4c6]/10'
                    : 'border-[#2c303a] hover:border-[#3d4250] bg-[#1a1c23]/60'
                }`}
              >
                <div className="w-10 h-10 rounded-full bg-[#232630] flex items-center justify-center text-[#00d4c6]">
                  <Music className="w-5 h-5" />
                </div>
                <p className="text-xs font-medium text-white">
                  Import Background Music
                </p>
                <p className="text-[11px] text-[#7e8494]">
                  Supports MP3, WAV, M4A, AAC, OGG
                </p>
              </button>
            ) : (
              <div className="flex-1 overflow-y-auto custom-scrollbar space-y-2 pr-1">
                {audioAssets.map((asset) => (
                  <div
                    key={asset.id}
                    draggable
                    onDragStart={(e) => handleDragStart(e, asset)}
                    className="group flex items-center gap-2.5 p-2.5 rounded-lg bg-[#1e2028] border border-[#2a2d36] hover:border-[#00d4c6]/60 cursor-grab active:cursor-grabbing"
                  >
                    <div className="w-8 h-8 rounded-md bg-[#00d4c6]/15 text-[#00d4c6] flex items-center justify-center shrink-0">
                      <Music className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-white truncate">{asset.name}</p>
                      <p className="text-[10px] font-mono text-[#7e8494]">
                        {formatDuration(asset.duration)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onAddMediaToTimeline(asset)}
                      title="Add audio to timeline"
                      className="w-7 h-7 rounded-md bg-[#00d4c6] text-[#091214] flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveMedia(asset.id)}
                      title="Remove audio"
                      className="w-6 h-6 rounded text-[#7e8494] hover:text-red-400 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
        {activeTab === 'graphics' && onAddGraphic && (
          <GraphicsLibraryPanel
            customPresets={customPresets}
            onAddGraphic={onAddGraphic}
            onDuplicatePreset={onDuplicatePreset ?? (() => {})}
            onDeletePreset={onDeletePreset ?? (() => {})}
          />
        )}

        {activeTab === 'assets' && (
          <AssetsLibraryPanel
            onAddFileToTimeline={async (file) => {
              const created = await onImportFiles([file]);
              if (created && created[0]) {
                onAddMediaToTimeline(created[0]);
              }
            }}
          />
        )}
      </div>
    </aside>
  );
}
