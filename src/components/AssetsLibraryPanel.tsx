import {
  Film,
  FolderOpen,
  Image as ImageIcon,
  Loader2,
  Music,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Upload,
  Volume2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CustomAssetCategory, CustomAssetItem } from '../types/editor';
import {
  fetchCustomAssetAsFile,
  fetchCustomAssets,
  uploadCustomAsset,
  type CustomAssetsByCategory,
} from '../utils/customAssets';

interface AssetsLibraryPanelProps {
  onAddFileToTimeline: (file: File) => Promise<void>;
}

const CATEGORIES: Array<{
  id: CustomAssetCategory;
  label: string;
  icon: typeof Volume2;
  accept: string;
}> = [
  { id: 'sfx', label: 'SFX', icon: Volume2, accept: 'audio/*' },
  { id: 'media', label: 'Media', icon: Film, accept: 'video/*,image/*' },
  { id: 'gifs', label: 'GIFs', icon: ImageIcon, accept: '.gif,image/gif' },
  { id: 'music', label: 'Music', icon: Music, accept: 'audio/*' },
];

function formatBytes(bytes: number): string {
  if (bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AssetsLibraryPanel({
  onAddFileToTimeline,
}: AssetsLibraryPanelProps) {
  const [activeCategory, setActiveCategory] =
    useState<CustomAssetCategory>('sfx');
  const [assetsByCategory, setAssetsByCategory] =
    useState<CustomAssetsByCategory>({
      sfx: [],
      media: [],
      gifs: [],
      music: [],
    });
  const [searchQuery, setSearchQuery] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isUploading, setIsUploading] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const loadAssets = useCallback(async () => {
    const data = await fetchCustomAssets();
    setAssetsByCategory(data);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    fetchCustomAssets().then((data) => {
      if (!active) return;
      setAssetsByCategory(data);
      setIsLoading(false);
    });

    const es = new EventSource('/api/custom-assets/events');
    es.addEventListener('update', () => {
      void loadAssets();
    });

    return () => {
      active = false;
      es.close();
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
    };
  }, [loadAssets]);

  const stopAudioPreview = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      audioRef.current = null;
    }
    setPlayingId(null);
  };

  const handleToggleAudioPreview = (item: CustomAssetItem) => {
    if (playingId === item.id) {
      stopAudioPreview();
      return;
    }
    stopAudioPreview();
    const audio = new Audio(item.url);
    audioRef.current = audio;
    setPlayingId(item.id);
    audio.onended = () => setPlayingId(null);
    audio.onerror = () => setPlayingId(null);
    void audio.play().catch(() => setPlayingId(null));
  };

  const handleUploadFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    setIsUploading(true);
    setStatusMessage(null);
    let addedCount = 0;
    let lastCategory: CustomAssetCategory | undefined;

    for (const file of list) {
      const res = await uploadCustomAsset(file, activeCategory);
      if (res.ok) {
        addedCount += 1;
        lastCategory = res.category;
      }
    }

    await loadAssets();
    setIsUploading(false);

    if (addedCount > 0) {
      if (lastCategory && lastCategory !== activeCategory && list.length === 1) {
        setActiveCategory(lastCategory);
      }
      setStatusMessage(
        `Saved ${addedCount} file${addedCount === 1 ? '' : 's'} to custom assets`
      );
      window.setTimeout(() => setStatusMessage(null), 3000);
    } else {
      setStatusMessage('Unsupported file type for this folder');
      window.setTimeout(() => setStatusMessage(null), 3000);
    }
  };

  const handleAddToTimeline = async (item: CustomAssetItem) => {
    setAddingId(item.id);
    try {
      const file = await fetchCustomAssetAsFile(item);
      await onAddFileToTimeline(file);
    } finally {
      setAddingId(null);
    }
  };

  const handleAssetDragStart = (
    e: React.DragEvent,
    item: CustomAssetItem
  ) => {
    e.dataTransfer.setData(
      'application/x-cutlite-custom-asset',
      JSON.stringify(item)
    );
    e.dataTransfer.effectAllowed = 'copy';
  };

  const currentItems = useMemo(() => {
    const items = assetsByCategory[activeCategory] ?? [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.fileName.toLowerCase().includes(q)
    );
  }, [assetsByCategory, activeCategory, searchQuery]);

  const activeCategoryMeta =
    CATEGORIES.find((c) => c.id === activeCategory) ?? CATEGORIES[0];

  return (
    <div
      className="flex flex-col h-full p-3 gap-2.5"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setIsDraggingOver(true);
        }
      }}
      onDragLeave={() => setIsDraggingOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingOver(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <FolderOpen className="w-3.5 h-3.5 text-[#00d4c6]" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#9aa0ad]">
            Assets Library
          </h2>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => void loadAssets()}
            title="Refresh custom assets"
            className="p-1.5 rounded-md text-[#8c92a0] hover:text-white hover:bg-[#232630] transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#232630] hover:bg-[#2d313d] disabled:opacity-50 text-xs font-medium text-white transition-colors cursor-pointer"
            title={`Import files into custom assets/${activeCategory}`}
          >
            {isUploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#00d4c6]" />
            ) : (
              <Upload className="w-3.5 h-3.5 text-[#00d4c6]" />
            )}
            <span>Import</span>
          </button>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={activeCategoryMeta.accept}
          className="hidden"
          onChange={(e) => {
            if (e.target.files) {
              void handleUploadFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />
      </div>

      {/* Category Tabs */}
      <div className="grid grid-cols-4 gap-1">
        {CATEGORIES.map((cat) => {
          const Icon = cat.icon;
          const count = assetsByCategory[cat.id]?.length ?? 0;
          const isActive = activeCategory === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                stopAudioPreview();
                setActiveCategory(cat.id);
              }}
              className={`flex flex-col items-center justify-center py-1.5 px-1 rounded-lg border text-[10px] font-medium transition-colors cursor-pointer ${
                isActive
                  ? 'bg-[#00d4c6]/15 border-[#00d4c6] text-[#00d4c6]'
                  : 'bg-[#121419] border-[#22252e] text-[#8c92a0] hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 mb-0.5" />
              <span>
                {cat.label} ({count})
              </span>
            </button>
          );
        })}
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[#6d7382] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={`Search ${activeCategoryMeta.label}...`}
          className="w-full bg-[#121419] border border-[#22252e] focus:border-[#00d4c6] rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-white placeholder-[#6d7382] outline-none"
        />
      </div>

      {statusMessage && (
        <div className="px-2.5 py-1.5 rounded-lg bg-[#00d4c6]/10 border border-[#00d4c6]/30 text-[11px] text-[#00d4c6]">
          {statusMessage}
        </div>
      )}

      {/* Dropzone / Content List */}
      <div
        className={`flex-1 min-h-0 overflow-y-auto custom-scrollbar rounded-lg border border-dashed transition-colors p-1.5 ${
          isDraggingOver
            ? 'border-[#00d4c6] bg-[#00d4c6]/10'
            : 'border-[#262932] bg-[#121419]/60'
        }`}
      >
        {isLoading ? (
          <div className="h-full flex items-center justify-center text-xs text-[#6d7382] gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-[#00d4c6]" />
            <span>Loading assets...</span>
          </div>
        ) : currentItems.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-3 gap-2">
            <activeCategoryMeta.icon className="w-7 h-7 text-[#454a57]" />
            <p className="text-xs text-[#8c92a0]">
              {searchQuery
                ? `No matching ${activeCategoryMeta.label}`
                : `No ${activeCategoryMeta.label} yet`}
            </p>
            <p className="text-[11px] text-[#6d7382] leading-relaxed">
              Drop files here, click Import, or place them in{' '}
              <span className="font-mono text-[#9aa0ad]">
                custom assets/{activeCategory}
              </span>
            </p>
          </div>
        ) : activeCategory === 'sfx' || activeCategory === 'music' ? (
          <div className="space-y-1.5">
            {currentItems.map((item) => {
              const isPlaying = playingId === item.id;
              const isAdding = addingId === item.id;
              return (
                <div
                  key={item.id}
                  draggable
                  onDragStart={(e) => handleAssetDragStart(e, item)}
                  title="Drag onto an Audio track or click + to add"
                  className="flex items-center gap-2 p-2 rounded-lg bg-[#1c1f26] border border-[#272a34] hover:border-[#383d4b] transition-colors cursor-grab active:cursor-grabbing"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleAudioPreview(item)}
                    title={isPlaying ? 'Stop preview' : 'Preview audio'}
                    className={`w-7 h-7 rounded-md flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                      isPlaying
                        ? 'bg-[#00d4c6] text-[#091214]'
                        : 'bg-[#13151a] text-[#00d4c6] hover:bg-[#262932]'
                    }`}
                  >
                    {isPlaying ? (
                      <Pause className="w-3.5 h-3.5" />
                    ) : (
                      <Play className="w-3.5 h-3.5" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <p className="text-xs text-white truncate">{item.name}</p>
                    <p className="text-[10px] text-[#7e8494] font-mono">
                      {item.ext.replace('.', '').toUpperCase()}
                      {item.size > 0 ? ` · ${formatBytes(item.size)}` : ''}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleAddToTimeline(item)}
                    disabled={isAdding}
                    title="Add to timeline"
                    className="p-1.5 rounded bg-[#00d4c6] hover:bg-[#18e3d5] disabled:opacity-50 text-[#091214] cursor-pointer shrink-0"
                  >
                    {isAdding ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Plus className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            {currentItems.map((item) => {
              const isAdding = addingId === item.id;
              return (
                <div
                  key={item.id}
                  draggable
                  onDragStart={(e) => handleAssetDragStart(e, item)}
                  title="Drag onto a Video track or click + to add"
                  className="group relative rounded-lg bg-[#1c1f26] border border-[#272a34] hover:border-[#00d4c6]/60 overflow-hidden transition-colors cursor-grab active:cursor-grabbing"
                >
                  <div className="aspect-video bg-[#0f1116] relative flex items-center justify-center overflow-hidden">
                    {item.mediaType === 'video' ? (
                      <video
                        src={item.url}
                        muted
                        preload="metadata"
                        className="w-full h-full object-cover pointer-events-none"
                      />
                    ) : (
                      <img
                        src={item.url}
                        alt={item.name}
                        className="w-full h-full object-cover pointer-events-none"
                      />
                    )}
                    <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-black/70 text-[9px] font-mono uppercase text-[#d0d4dc]">
                      {item.ext.replace('.', '')}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleAddToTimeline(item)}
                      disabled={isAdding}
                      title="Add to timeline"
                      className="absolute bottom-1 right-1 p-1 rounded bg-[#00d4c6] text-[#091214] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer shadow disabled:opacity-70"
                    >
                      {isAdding ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <div className="px-2 py-1.5">
                    <p className="text-[11px] text-[#e8eaed] truncate">
                      {item.name}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Folder path hint */}
      <div className="text-[10px] text-[#6d7382] flex items-center justify-between px-0.5">
        <span className="truncate font-mono">
          custom assets/{activeCategory}
        </span>
        <span className="shrink-0 text-[#00d4c6]/80">Auto-synced</span>
      </div>
    </div>
  );
}
