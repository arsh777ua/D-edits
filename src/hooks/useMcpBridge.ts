import { useEffect, useRef } from 'react';
import type {
  AudioClip,
  CaptionTemplateId,
  CaptionWord,
  GraphicClip,
  GraphicPreset,
  ProjectRecord,
  ProjectSettings,
  TextClip,
  TimelineClip,
  TrackType,
  VideoClip,
} from '../types/editor';
import { fetchCustomAssetAsFile, fetchCustomAssets } from '../utils/customAssets';
import { BUILTIN_GRAPHIC_PRESETS } from '../utils/graphicTemplates';
import { DEFAULT_PROJECT_SETTINGS } from '../utils/projectConfig';
import { fetchSfxList } from '../utils/sfx';
import {
  autoRemoveSilenceFromTimeline,
  buildClipsFromActiveSegments,
  decodeAssetAudioBuffer,
  detectActiveSegments,
  type SilenceRemovalOptions,
} from '../utils/silenceRemoval';
import {
  deleteGapsFromClips,
  findTrackGaps,
  MIN_CLIP_DURATION,
  rippleDeleteLeftAtTime,
  rippleDeleteRightAtTime,
  splitClipAtTime,
} from '../utils/timeline';
import { uid } from '../utils/time';
import { renderTimelineAudioToWav } from '../utils/timelineAudio';
import type { useEditorState } from './useEditorState';

const BRIDGE_URL = 'http://127.0.0.1:8766';

type EditorHandle = ReturnType<typeof useEditorState>;

export interface McpBridgeOptions {
  editor: EditorHandle;
  screen: 'home' | 'editor';
  activeProject: ProjectRecord | null;
  projects: ProjectRecord[];
  projectSettings: ProjectSettings;
  customGraphicPresets: GraphicPreset[];
  onCreateProject: (name: string, settings: ProjectSettings) => Promise<void>;
  onOpenProject: (record: ProjectRecord) => Promise<void>;
  onUpdateProjectSettings: (name: string, settings: ProjectSettings) => Promise<void>;
  onSaveGraphicPreset: (clip: GraphicClip, name: string) => void;
  onDeleteGraphicPreset: (presetId: string) => void;
  onSetExportOpen: (open: boolean) => void;
  onRenderTimeline?: (scope: 'timeline' | 'selected', clipId?: string) => Promise<void>;
}

function serializeState(opts: McpBridgeOptions) {
  const { editor, screen, activeProject, projects, projectSettings } = opts;
  return {
    screen,
    activeProjectId: activeProject?.id ?? null,
    projectName: editor.projectName,
    projectSettings,
    projectDuration: editor.projectDuration,
    playhead: editor.playhead,
    isPlaying: editor.isPlaying,
    zoom: editor.zoom,
    canUndo: editor.canUndo,
    canRedo: editor.canRedo,
    selectedClipIds: editor.selectedClipIds,
    tracks: editor.tracks,
    mediaAssets: editor.mediaAssets.map((a) => ({
      id: a.id,
      name: a.name,
      type: a.type,
      duration: a.duration,
      width: a.width,
      height: a.height,
      mimeType: a.mimeType,
    })),
    clips: editor.clips,
    projects: projects.map((p) => ({
      id: p.id,
      name: p.name,
      duration: p.duration,
      settings: p.settings,
      updatedAt: p.updatedAt,
    })),
  };
}

export function useMcpBridge(options: McpBridgeOptions) {
  const latestRef = useRef(options);
  useEffect(() => {
    latestRef.current = options;
  });

  // Sync state snapshot to the local bridge
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const snapshot = serializeState(latestRef.current);
      void fetch(`${BRIDGE_URL}/state`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snapshot),
      }).catch(() => {});
    }, 120);
    return () => window.clearTimeout(timer);
  }, [
    options.screen,
    options.activeProject?.id,
    options.editor.projectName,
    options.projectSettings,
    options.editor.projectDuration,
    options.editor.playhead,
    options.editor.isPlaying,
    options.editor.zoom,
    options.editor.tracks,
    options.editor.mediaAssets,
    options.editor.clips,
    options.editor.selectedClipIds,
    options.editor.canUndo,
    options.editor.canRedo,
    options.projects,
  ]);

  // Listen for commands from the bridge over SSE
  useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;
    let reconnectTimer: number | null = null;

    const postResult = async (
      id: string,
      ok: boolean,
      result?: unknown,
      error?: string
    ) => {
      await fetch(`${BRIDGE_URL}/result`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, ok, result, error }),
      }).catch(() => {});
    };

    const handleCommand = async (id: string, action: string, params: Record<string, unknown>) => {
      const opts = latestRef.current;
      const { editor } = opts;

      try {
        switch (action) {
          case 'get_state': {
            await postResult(id, true, serializeState(opts));
            return;
          }

          case 'list_projects': {
            await postResult(
              id,
              true,
              opts.projects.map((p) => ({
                id: p.id,
                name: p.name,
                duration: p.duration,
                settings: p.settings,
                updatedAt: p.updatedAt,
              }))
            );
            return;
          }

          case 'create_project': {
            const name = typeof params.name === 'string' && params.name.trim()
              ? params.name.trim()
              : 'AI Video Project';
            const settings: ProjectSettings = {
              ...DEFAULT_PROJECT_SETTINGS,
              width: typeof params.width === 'number' ? params.width : DEFAULT_PROJECT_SETTINGS.width,
              height: typeof params.height === 'number' ? params.height : DEFAULT_PROJECT_SETTINGS.height,
              fps: (typeof params.fps === 'number' ? params.fps : DEFAULT_PROJECT_SETTINGS.fps) as ProjectSettings['fps'],
              resolutionPreset:
                (typeof params.resolutionPreset === 'string'
                  ? params.resolutionPreset
                  : DEFAULT_PROJECT_SETTINGS.resolutionPreset) as ProjectSettings['resolutionPreset'],
              aspectRatioPreset:
                (typeof params.aspectRatioPreset === 'string'
                  ? params.aspectRatioPreset
                  : DEFAULT_PROJECT_SETTINGS.aspectRatioPreset) as ProjectSettings['aspectRatioPreset'],
            };
            await opts.onCreateProject(name, settings);
            await postResult(id, true, { name, settings });
            return;
          }

          case 'open_project': {
            const projectId = String(params.projectId ?? '');
            const target = opts.projects.find((p) => p.id === projectId);
            if (!target) {
              await postResult(id, false, undefined, `Project not found: ${projectId}`);
              return;
            }
            await opts.onOpenProject(target);
            await postResult(id, true, { id: target.id, name: target.name });
            return;
          }

          case 'update_project_settings': {
            if (!opts.activeProject) {
              await postResult(id, false, undefined, 'No active project open');
              return;
            }
            const nextName =
              typeof params.name === 'string' && params.name.trim()
                ? params.name.trim()
                : opts.editor.projectName;
            const nextSettings: ProjectSettings = {
              ...opts.projectSettings,
              width: typeof params.width === 'number' ? params.width : opts.projectSettings.width,
              height: typeof params.height === 'number' ? params.height : opts.projectSettings.height,
              fps: (typeof params.fps === 'number' ? params.fps : opts.projectSettings.fps) as ProjectSettings['fps'],
            };
            await opts.onUpdateProjectSettings(nextName, nextSettings);
            await postResult(id, true, { name: nextName, settings: nextSettings });
            return;
          }

          case 'import_media_url': {
            const url = String(params.url ?? '');
            const name = String(params.name ?? 'media');
            const mimeType = String(params.mimeType ?? 'application/octet-stream');
            if (!url) {
              await postResult(id, false, undefined, 'Missing media URL');
              return;
            }
            const resp = await fetch(url);
            if (!resp.ok) {
              await postResult(id, false, undefined, `Failed to fetch media: ${resp.status}`);
              return;
            }
            const blob = await resp.blob();
            const file = new File([blob], name, { type: mimeType || blob.type });
            const created = await editor.addMediaFiles([file]);
            if (created.length === 0) {
              await postResult(id, false, undefined, `Unsupported or unreadable media file: ${name}`);
              return;
            }
            const asset = created[0];
            await postResult(id, true, {
              id: asset.id,
              name: asset.name,
              type: asset.type,
              duration: asset.duration,
              width: asset.width,
              height: asset.height,
              mimeType: asset.mimeType,
            });
            return;
          }

          case 'remove_media': {
            const assetId = String(params.assetId ?? '');
            const exists = editor.mediaAssets.some((a) => a.id === assetId);
            if (!exists) {
              await postResult(id, false, undefined, `Media asset not found: ${assetId}`);
              return;
            }
            editor.removeMediaAsset(assetId);
            await postResult(id, true, { removedAssetId: assetId });
            return;
          }

          case 'add_media_to_timeline': {
            const assetId = String(params.assetId ?? '');
            const asset = editor.mediaAssets.find((a) => a.id === assetId);
            if (!asset) {
              await postResult(id, false, undefined, `Media asset not found: ${assetId}`);
              return;
            }
            const startTime =
              typeof params.startTime === 'number' ? params.startTime : undefined;
            const trackIndex =
              typeof params.trackIndex === 'number' ? params.trackIndex : 0;
            editor.addMediaToTimeline(asset, startTime, trackIndex);
            await postResult(id, true, {
              addedAssetId: asset.id,
              name: asset.name,
              trackIndex,
              startTime: startTime ?? 'end-of-track',
            });
            return;
          }

          case 'add_text_clip': {
            const preset: Partial<TextClip> = {
              text: typeof params.text === 'string' ? params.text : 'Text Overlay',
              duration: typeof params.duration === 'number' ? Math.max(0.2, params.duration) : 4,
              fontSize: typeof params.fontSize === 'number' ? params.fontSize : 42,
              color: typeof params.color === 'string' ? params.color : '#ffffff',
              fontFamily: typeof params.fontFamily === 'string' ? params.fontFamily : 'Inter, sans-serif',
              x: typeof params.x === 'number' ? params.x : 0,
              y: typeof params.y === 'number' ? params.y : 25,
              bold: typeof params.bold === 'boolean' ? params.bold : undefined,
              outlineColor: typeof params.outlineColor === 'string' ? params.outlineColor : undefined,
              outlineWidth: typeof params.outlineWidth === 'number' ? params.outlineWidth : undefined,
              bgColor: typeof params.bgColor === 'string' ? params.bgColor : undefined,
              bgOpacity: typeof params.bgOpacity === 'number' ? params.bgOpacity : undefined,
            };
            const trackIndex = typeof params.trackIndex === 'number' ? params.trackIndex : 0;
            const startTime = typeof params.startTime === 'number' ? params.startTime : undefined;
            editor.addTextClip(preset, trackIndex, startTime);
            await postResult(id, true, { added: true, text: preset.text });
            return;
          }

          case 'add_caption_clips': {
            const segments = Array.isArray(params.segments)
              ? (params.segments as Array<{
                  start: number;
                  end: number;
                  text: string;
                  words?: CaptionWord[];
                }>)
              : [];
            if (segments.length === 0) {
              await postResult(id, false, undefined, 'No caption segments provided');
              return;
            }
            const rawStyle = (params.style ?? {}) as Record<string, unknown>;
            const style = {
              fontSize: typeof rawStyle.fontSize === 'number' ? rawStyle.fontSize : 40,
              color: typeof rawStyle.color === 'string' ? rawStyle.color : '#ffffff',
              y: typeof rawStyle.y === 'number' ? rawStyle.y : 34,
              fontFamily: typeof rawStyle.fontFamily === 'string' ? rawStyle.fontFamily : 'Inter, sans-serif',
              captionTemplate: (typeof rawStyle.captionTemplate === 'string'
                ? rawStyle.captionTemplate
                : 'phrase-highlight') as CaptionTemplateId,
              highlightColor: typeof rawStyle.highlightColor === 'string' ? rawStyle.highlightColor : '#fde047',
              bgColor: typeof rawStyle.bgColor === 'string' ? rawStyle.bgColor : '#000000',
              bgOpacity: typeof rawStyle.bgOpacity === 'number' ? rawStyle.bgOpacity : 0,
              outlineWidth: typeof rawStyle.outlineWidth === 'number' ? rawStyle.outlineWidth : 2,
            };
            const trackIndex =
              typeof params.trackIndex === 'number'
                ? params.trackIndex
                : undefined;
            editor.addCaptionClips(segments, style, trackIndex);
            await postResult(id, true, { count: segments.length });
            return;
          }

          case 'list_graphic_presets': {
            const allPresets = [...BUILTIN_GRAPHIC_PRESETS, ...opts.customGraphicPresets];
            await postResult(
              id,
              true,
              allPresets.map((p) => ({
                id: p.id,
                name: p.name,
                description: p.description,
                templateId: p.templateId,
                category: p.category,
                defaultDuration: p.defaultDuration,
                isCustom: Boolean(p.isCustom),
                layers: p.layers,
                specific: p.specific,
                sfx: p.sfx,
              }))
            );
            return;
          }

          case 'add_graphic_clip': {
            const allPresets = [...BUILTIN_GRAPHIC_PRESETS, ...opts.customGraphicPresets];
            const presetId = typeof params.presetId === 'string' ? params.presetId : undefined;
            const templateId = typeof params.templateId === 'string' ? params.templateId : undefined;
            const basePreset =
              (presetId ? allPresets.find((p) => p.id === presetId) : undefined) ??
              (templateId ? allPresets.find((p) => p.templateId === templateId) : undefined);

            if (!basePreset) {
              await postResult(
                id,
                false,
                undefined,
                `Graphic preset not found (presetId=${presetId ?? 'none'}, templateId=${templateId ?? 'none'}). Call list_graphic_presets first.`
              );
              return;
            }

            const overriddenPreset: GraphicPreset = {
              ...basePreset,
              defaultDuration:
                typeof params.duration === 'number'
                  ? Math.max(0.2, params.duration)
                  : basePreset.defaultDuration,
              layers: Array.isArray(params.layers)
                ? (params.layers as GraphicPreset['layers'])
                : basePreset.layers,
              visual:
                params.visual && typeof params.visual === 'object'
                  ? { ...basePreset.visual, ...(params.visual as Partial<GraphicPreset['visual']>) }
                  : basePreset.visual,
              transform:
                params.transform && typeof params.transform === 'object'
                  ? { ...basePreset.transform, ...(params.transform as Partial<GraphicPreset['transform']>) }
                  : basePreset.transform,
              animation:
                params.animation && typeof params.animation === 'object'
                  ? { ...basePreset.animation, ...(params.animation as Partial<GraphicPreset['animation']>) }
                  : basePreset.animation,
              specific:
                params.specific && typeof params.specific === 'object'
                  ? { ...basePreset.specific, ...(params.specific as Partial<GraphicPreset['specific']>) }
                  : basePreset.specific,
              sfx:
                params.sfx && typeof params.sfx === 'object'
                  ? {
                      enabled: true,
                      sfxFile: 'pop.mp3',
                      volume: 0.85,
                      triggerMode: 'on-start',
                      ...(basePreset.sfx ?? {}),
                      ...(params.sfx as Partial<NonNullable<GraphicPreset['sfx']>>),
                    }
                  : basePreset.sfx,
            };

            const trackIndex = typeof params.trackIndex === 'number' ? params.trackIndex : 0;
            const startTime = typeof params.startTime === 'number' ? params.startTime : undefined;
            editor.addGraphicClip(overriddenPreset, trackIndex, startTime);
            await postResult(id, true, {
              added: true,
              presetId: basePreset.id,
              templateId: basePreset.templateId,
              name: basePreset.name,
              trackIndex,
              startTime: startTime ?? editor.playhead,
            });
            return;
          }

          case 'save_graphic_preset': {
            const clipId = String(params.clipId ?? '');
            const name = String(params.name ?? '');
            const target = editor.clips.find(
              (c): c is GraphicClip => c.id === clipId && c.trackType === 'graphics'
            );
            if (!target) {
              await postResult(id, false, undefined, `Graphic clip not found: ${clipId}`);
              return;
            }
            opts.onSaveGraphicPreset(target, name || `${target.name} Preset`);
            await postResult(id, true, { savedFromClipId: clipId, name });
            return;
          }

          case 'delete_graphic_preset': {
            const presetId = String(params.presetId ?? '');
            if (!presetId) {
              await postResult(id, false, undefined, 'Missing presetId');
              return;
            }
            opts.onDeleteGraphicPreset(presetId);
            await postResult(id, true, { deletedPresetId: presetId });
            return;
          }

          case 'list_sfx': {
            const files = await fetchSfxList();
            await postResult(id, true, files);
            return;
          }

          case 'remove_silence': {
            const rawClipId = params.clipId ? String(params.clipId) : '';
            const silenceOpts: SilenceRemovalOptions = {
              thresholdDb:
                typeof params.thresholdDb === 'number' ? params.thresholdDb : -40,
              minSilenceSec:
                typeof params.minSilenceSec === 'number' ? params.minSilenceSec : 0.5,
              paddingSec:
                typeof params.paddingSec === 'number' ? params.paddingSec : 0.3,
              rippleCloseGaps:
                typeof params.rippleCloseGaps === 'boolean' ? params.rippleCloseGaps : true,
            };

            if (!rawClipId || rawClipId === 'all') {
              const res = await autoRemoveSilenceFromTimeline(
                editor.clips,
                editor.mediaAssets,
                silenceOpts
              );
              if (res.clipsProcessed > 0) {
                editor.applyEdit(() => res.clips);
              }
              await postResult(id, true, {
                mode: 'all',
                clipsProcessed: res.clipsProcessed,
                totalRemovedSeconds: Number(res.totalRemovedSeconds.toFixed(2)),
              });
              return;
            }

            const clipId = rawClipId;
            const target = editor.clips.find(
              (c): c is VideoClip | AudioClip =>
                c.id === clipId && (c.trackType === 'video' || c.trackType === 'audio')
            );
            if (!target) {
              await postResult(
                id,
                false,
                undefined,
                `Video or audio clip not found: ${clipId}`
              );
              return;
            }
            const asset = editor.mediaAssets.find((a) => a.id === target.mediaId);
            if (!asset) {
              await postResult(id, false, undefined, `Media asset not found for clip: ${clipId}`);
              return;
            }
            if (target.trackType === 'video' && target.mediaType === 'image') {
              await postResult(id, false, undefined, 'Cannot remove silence from an image clip');
              return;
            }

            const audioBuffer = await decodeAssetAudioBuffer(asset);
            const analysis = detectActiveSegments(audioBuffer, target, silenceOpts);
            if (analysis.segments.length === 0) {
              await postResult(
                id,
                false,
                undefined,
                'No active audio segments detected above threshold; try lowering thresholdDb.'
              );
              return;
            }

            const replacementClips = buildClipsFromActiveSegments(
              target,
              analysis.segments,
              silenceOpts.rippleCloseGaps
            );

            editor.applyEdit((prev) =>
              prev.flatMap((c) => (c.id === target.id ? replacementClips : [c]))
            );
            if (replacementClips[0]) {
              editor.setSelectedClipId(replacementClips[0].id);
            }

            await postResult(id, true, {
              clipId,
              originalDuration: analysis.originalDuration,
              keptDuration: analysis.keptDuration,
              removedSeconds: analysis.removedSeconds,
              segmentCount: replacementClips.length,
              newClipIds: replacementClips.map((c) => c.id),
            });
            return;
          }

          case 'update_clip': {
            const clipId = String(params.clipId ?? '');
            const rawPatch = (params.patch ?? {}) as Record<string, unknown>;
            const target = editor.clips.find((c) => c.id === clipId);
            if (!target) {
              await postResult(id, false, undefined, `Clip not found: ${clipId}`);
              return;
            }

            let patch: Partial<TimelineClip> = rawPatch as Partial<TimelineClip>;
            if (target.trackType === 'graphics') {
              const gPatch: Partial<GraphicClip> = { ...(rawPatch as Partial<GraphicClip>) };
              if (rawPatch.visual && typeof rawPatch.visual === 'object') {
                gPatch.visual = { ...target.visual, ...(rawPatch.visual as Partial<GraphicClip['visual']>) };
              }
              if (rawPatch.transform && typeof rawPatch.transform === 'object') {
                gPatch.transform = {
                  ...target.transform,
                  ...(rawPatch.transform as Partial<GraphicClip['transform']>),
                };
              }
              if (rawPatch.animation && typeof rawPatch.animation === 'object') {
                gPatch.animation = {
                  ...target.animation,
                  ...(rawPatch.animation as Partial<GraphicClip['animation']>),
                };
              }
              if (rawPatch.specific && typeof rawPatch.specific === 'object') {
                gPatch.specific = {
                  ...target.specific,
                  ...(rawPatch.specific as Partial<GraphicClip['specific']>),
                };
              }
              if (rawPatch.sfx && typeof rawPatch.sfx === 'object') {
                gPatch.sfx = {
                  enabled: true,
                  sfxFile: 'pop.mp3',
                  volume: 0.85,
                  triggerMode: 'on-start',
                  ...(target.sfx ?? {}),
                  ...(rawPatch.sfx as Partial<NonNullable<GraphicClip['sfx']>>),
                };
              }
              patch = gPatch;
            }

            editor.updateClip(clipId, patch, true);
            await postResult(id, true, { clipId, patch });
            return;
          }

          case 'delete_clips': {
            const clipIds = Array.isArray(params.clipIds)
              ? params.clipIds.map(String)
              : editor.selectedClipIds;
            if (clipIds.length === 0) {
              await postResult(id, false, undefined, 'No clipIds provided or selected');
              return;
            }
            const toRemove = new Set(clipIds);
            editor.applyEdit((prev) => prev.filter((c) => !toRemove.has(c.id)));
            editor.setSelectedClipIds((prev) => prev.filter((cid) => !toRemove.has(cid)));
            await postResult(id, true, { deletedClipIds: clipIds });
            return;
          }

          case 'split_clip': {
            const clipId = String(params.clipId ?? '');
            const time = Number(params.time);
            const target = editor.clips.find((c) => c.id === clipId);
            if (!target) {
              await postResult(id, false, undefined, `Clip not found: ${clipId}`);
              return;
            }
            if (!Number.isFinite(time) || time <= target.startTime + 0.2 || time >= target.startTime + target.duration - 0.2) {
              await postResult(
                id,
                false,
                undefined,
                `Split time ${time}s must be at least 0.2s inside clip [${target.startTime}, ${target.startTime + target.duration}]`
              );
              return;
            }
            editor.applyEdit((prev) => splitClipAtTime(prev, clipId, time));
            await postResult(id, true, { clipId, splitAt: time });
            return;
          }

          case 'ripple_delete_left': {
            const clipId = String(params.clipId ?? '');
            const time = Number(params.time);
            const res = rippleDeleteLeftAtTime(editor.clips, clipId, time);
            if (!res) {
              await postResult(id, false, undefined, 'Cannot ripple delete left at the given clip/time');
              return;
            }
            editor.applyEdit(() => res.clips);
            editor.setPlayhead(res.nextPlayhead);
            await postResult(id, true, { clipId, time, nextPlayhead: res.nextPlayhead });
            return;
          }

          case 'ripple_delete_right': {
            const clipId = String(params.clipId ?? '');
            const time = Number(params.time);
            const nextClips = rippleDeleteRightAtTime(editor.clips, clipId, time);
            if (!nextClips) {
              await postResult(id, false, undefined, 'Cannot ripple delete right at the given clip/time');
              return;
            }
            editor.applyEdit(() => nextClips);
            await postResult(id, true, { clipId, time });
            return;
          }

          case 'select_clips': {
            const clipIds = Array.isArray(params.clipIds) ? params.clipIds.map(String) : [];
            editor.setSelectedClipIds(clipIds);
            await postResult(id, true, { selectedClipIds: clipIds });
            return;
          }

          case 'set_playhead': {
            const time = Math.max(0, Number(params.time ?? 0));
            editor.setIsPlaying(false);
            editor.setPlayhead(time);
            await postResult(id, true, { playhead: time });
            return;
          }

          case 'set_playback': {
            const playing = Boolean(params.playing);
            editor.setIsPlaying(playing);
            await postResult(id, true, { isPlaying: playing });
            return;
          }

          case 'set_zoom': {
            const zoom = Math.max(10, Math.min(300, Number(params.zoom ?? 50)));
            editor.setZoom(zoom);
            await postResult(id, true, { zoom });
            return;
          }

          case 'add_track': {
            const type = String(params.type ?? 'video') as TrackType;
            editor.addTrack(type);
            await postResult(id, true, { addedTrackType: type });
            return;
          }

          case 'remove_track': {
            const type = String(params.type ?? '') as TrackType;
            const index = Number(params.index ?? 0);
            editor.removeTrack(type, index);
            await postResult(id, true, { removed: { type, index } });
            return;
          }

          case 'remove_empty_tracks': {
            const beforeCount = editor.tracks.length;
            editor.removeEmptyTracks();
            await postResult(id, true, { previousTrackCount: beforeCount });
            return;
          }

          case 'list_timeline_gaps': {
            const filterType = params.trackType
              ? (String(params.trackType) as TrackType)
              : null;
            const filterIndex =
              typeof params.trackIndex === 'number' ? params.trackIndex : null;
            const betweenOnly = Boolean(params.betweenClipsOnly);
            const gaps = editor.tracks
              .filter(
                (t) =>
                  (!filterType || t.type === filterType) &&
                  (filterIndex === null || t.index === filterIndex)
              )
              .flatMap((t) => findTrackGaps(editor.clips, t.type, t.index))
              .filter((g) => (!betweenOnly ? true : !g.isLeading));
            await postResult(id, true, { count: gaps.length, gaps });
            return;
          }

          case 'delete_timeline_gaps': {
            const allGaps = editor.tracks.flatMap((t) =>
              findTrackGaps(editor.clips, t.type, t.index)
            );
            let targetGaps = allGaps;
            if (Array.isArray(params.gapIds) && params.gapIds.length > 0) {
              const idSet = new Set(params.gapIds.map(String));
              targetGaps = allGaps.filter((g) => idSet.has(g.id));
            } else if (params.allBetweenClips !== false) {
              targetGaps = allGaps.filter((g) => !g.isLeading);
            }
            if (targetGaps.length === 0) {
              await postResult(id, true, { deletedCount: 0 });
              return;
            }
            editor.applyEdit((prev) => deleteGapsFromClips(prev, targetGaps));
            await postResult(id, true, {
              deletedCount: targetGaps.length,
              deletedGaps: targetGaps.map((g) => g.id),
            });
            return;
          }

          case 'list_custom_assets': {
            const all = await fetchCustomAssets();
            const cat = params.category ? String(params.category) : null;
            if (cat && cat in all) {
              await postResult(id, true, {
                category: cat,
                assets: all[cat as keyof typeof all],
              });
            } else {
              await postResult(id, true, { categories: all });
            }
            return;
          }

          case 'import_custom_asset': {
            const all = await fetchCustomAssets();
            const fileName = String(params.fileName ?? '');
            const category = params.category ? String(params.category) : null;
            const pool =
              category && category in all
                ? all[category as keyof typeof all]
                : [...all.sfx, ...all.media, ...all.gifs, ...all.music];
            const found = pool.find(
              (a) =>
                a.fileName === fileName ||
                a.name.toLowerCase() === fileName.toLowerCase() ||
                a.id === fileName
            );
            if (!found) {
              await postResult(
                id,
                false,
                undefined,
                `Custom asset not found: ${fileName}`
              );
              return;
            }
            const file = await fetchCustomAssetAsFile(found);
            const created = await editor.addMediaFiles([file]);
            if (created.length === 0) {
              await postResult(
                id,
                false,
                undefined,
                `Failed to import custom asset: ${found.fileName}`
              );
              return;
            }
            const asset = created[0];
            const addToTimeline = params.addToTimeline !== false;
            if (addToTimeline) {
              const startTime =
                typeof params.startTime === 'number'
                  ? params.startTime
                  : undefined;
              const trackIndex =
                typeof params.trackIndex === 'number' ? params.trackIndex : 0;
              editor.addMediaToTimeline(asset, startTime, trackIndex);
            }
            await postResult(id, true, {
              assetId: asset.id,
              name: asset.name,
              type: asset.type,
              duration: asset.duration,
              addedToTimeline: addToTimeline,
            });
            return;
          }

          case 'transcribe_timeline': {
            const mode = params.mode === 'english' ? 'english' : 'hinglish';
            const clipIds = Array.isArray(params.clipIds)
              ? new Set(params.clipIds.map(String))
              : null;
            const targetClips = clipIds
              ? editor.clips.filter((c) => clipIds.has(c.id))
              : editor.clips;
            if (targetClips.length === 0) {
              await postResult(id, false, undefined, 'No clips to transcribe');
              return;
            }
            const wav = await renderTimelineAudioToWav(
              targetClips,
              editor.mediaAssets
            );
            if (!wav) {
              await postResult(
                id,
                false,
                undefined,
                'No playable audio found in the selected clips'
              );
              return;
            }
            const form = new FormData();
            form.append('file', wav);
            form.append('mode', mode);
            const res = await fetch('/api/transcribe', {
              method: 'POST',
              body: form,
            });
            if (!res.ok) {
              const errData = (await res.json().catch(() => ({}))) as {
                error?: string;
              };
              await postResult(
                id,
                false,
                undefined,
                errData.error || `Transcription error (${res.status})`
              );
              return;
            }
            const data = (await res.json()) as {
              segments?: unknown[];
              device?: string;
              model?: string;
            };
            await postResult(id, true, {
              mode,
              segmentCount: data.segments?.length ?? 0,
              segments: data.segments ?? [],
              device: data.device,
            });
            return;
          }

          case 'create_compound_clip': {
            if (Array.isArray(params.clipIds) && params.clipIds.length > 0) {
              editor.setSelectedClipIds(params.clipIds.map(String));
            }
            const ok = editor.createCompoundClip();
            if (!ok) {
              await postResult(
                id,
                false,
                undefined,
                'Could not create compound clip (select 1+ non-compound clips)'
              );
              return;
            }
            await postResult(id, true, { created: true });
            return;
          }

          case 'uncompound_clip': {
            const clipId = params.clipId ? String(params.clipId) : undefined;
            const ok = editor.uncompoundClip(clipId);
            if (!ok) {
              await postResult(
                id,
                false,
                undefined,
                'Target clip is not a compound clip'
              );
              return;
            }
            await postResult(id, true, { uncompounded: true });
            return;
          }

          case 'render_timeline': {
            if (!opts.onRenderTimeline) {
              await postResult(id, false, undefined, 'Render handler unavailable');
              return;
            }
            const scope = params.scope === 'selected' ? 'selected' : 'timeline';
            const clipId = params.clipId ? String(params.clipId) : undefined;
            await opts.onRenderTimeline(scope, clipId);
            await postResult(id, true, { rendered: true, scope, clipId });
            return;
          }

          case 'trim_clip': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find((c) => c.id === clipId);
            if (!target) {
              await postResult(id, false, undefined, `Clip not found: ${clipId}`);
              return;
            }
            const speed = target.trackType === 'video' ? target.speed : 1;
            const isBounded =
              target.trackType === 'audio' ||
              (target.trackType === 'video' && target.mediaType === 'video');
            const origStart = target.startTime;
            const origEnd = target.startTime + target.duration;

            let nextStart =
              typeof params.newStartTime === 'number'
                ? Math.max(0, params.newStartTime)
                : typeof params.trimStartDelta === 'number'
                  ? origStart + params.trimStartDelta
                  : origStart;
            if (isBounded) {
              const minStart = origStart - target.sourceStart / speed;
              nextStart = Math.max(0, minStart, nextStart);
            }

            let nextEnd =
              typeof params.newDuration === 'number'
                ? nextStart + Math.max(MIN_CLIP_DURATION, params.newDuration)
                : typeof params.trimEndDelta === 'number'
                  ? origEnd + params.trimEndDelta
                  : origEnd;
            if (isBounded) {
              const startDelta = nextStart - origStart;
              const nextSourceStart = Math.max(
                0,
                target.sourceStart + startDelta * speed
              );
              const maxEnd =
                nextStart + (target.sourceDuration - nextSourceStart) / speed;
              nextEnd = Math.min(nextEnd, maxEnd);
            }
            if (nextEnd - nextStart < MIN_CLIP_DURATION) {
              await postResult(
                id,
                false,
                undefined,
                `Resulting clip duration must be at least ${MIN_CLIP_DURATION}s`
              );
              return;
            }

            const startDelta = nextStart - origStart;
            const endDelta = origEnd - nextEnd;
            const ripple = Boolean(params.ripple);

            editor.applyEdit((prev) =>
              prev.map((c) => {
                if (c.id === clipId) {
                  return {
                    ...c,
                    startTime: nextStart,
                    duration: nextEnd - nextStart,
                    sourceStart: isBounded
                      ? Math.max(0, c.sourceStart + startDelta * speed)
                      : c.sourceStart,
                  };
                }
                if (
                  ripple &&
                  endDelta > 0.01 &&
                  c.trackType === target.trackType &&
                  (c.trackIndex ?? 0) === (target.trackIndex ?? 0) &&
                  c.startTime >= origEnd - 0.001
                ) {
                  return {
                    ...c,
                    startTime: Math.max(0, c.startTime - endDelta),
                  };
                }
                return c;
              })
            );
            await postResult(id, true, {
              clipId,
              startTime: nextStart,
              duration: nextEnd - nextStart,
              ripple,
            });
            return;
          }

          case 'cut_clip_range': {
            const clipId = String(params.clipId ?? '');
            const rangeStart = Number(params.rangeStart);
            const rangeEnd = Number(params.rangeEnd);
            const ripple = params.ripple !== false;
            const target = editor.clips.find((c) => c.id === clipId);
            if (!target) {
              await postResult(id, false, undefined, `Clip not found: ${clipId}`);
              return;
            }
            const clipEnd = target.startTime + target.duration;
            const cutStart = Math.max(target.startTime, rangeStart);
            const cutEnd = Math.min(clipEnd, rangeEnd);
            const cutDur = cutEnd - cutStart;
            if (!Number.isFinite(cutDur) || cutDur <= 0.02) {
              await postResult(
                id,
                false,
                undefined,
                `Invalid cut range [${rangeStart}, ${rangeEnd}] for clip [${target.startTime}, ${clipEnd}]`
              );
              return;
            }

            const speed = target.trackType === 'video' ? target.speed : 1;
            const leftDur = cutStart - target.startTime;
            const rightDur = clipEnd - cutEnd;
            const replacements: TimelineClip[] = [];

            if (leftDur >= MIN_CLIP_DURATION) {
              replacements.push({
                ...target,
                duration: leftDur,
              });
            }
            if (rightDur >= MIN_CLIP_DURATION) {
              const rightStart = ripple
                ? target.startTime + (leftDur >= MIN_CLIP_DURATION ? leftDur : 0)
                : cutEnd;
              replacements.push({
                ...target,
                id: leftDur >= MIN_CLIP_DURATION ? uid('clip') : target.id,
                startTime: rightStart,
                duration: rightDur,
                sourceStart:
                  target.sourceStart + (cutEnd - target.startTime) * speed,
              });
            }

            const totalShift = ripple
              ? target.duration -
                replacements.reduce((sum, r) => sum + r.duration, 0)
              : 0;

            editor.applyEdit((prev) =>
              prev
                .flatMap((c) => (c.id === clipId ? replacements : [c]))
                .map((c) => {
                  if (
                    ripple &&
                    totalShift > 0.01 &&
                    c.trackType === target.trackType &&
                    (c.trackIndex ?? 0) === (target.trackIndex ?? 0) &&
                    c.startTime >= clipEnd - 0.001
                  ) {
                    return {
                      ...c,
                      startTime: Math.max(0, c.startTime - totalShift),
                    };
                  }
                  return c;
                })
            );
            await postResult(id, true, {
              clipId,
              cutStart,
              cutEnd,
              removedDuration: Number(cutDur.toFixed(2)),
              remainingClipIds: replacements.map((r) => r.id),
            });
            return;
          }

          case 'move_clip': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find((c) => c.id === clipId);
            if (!target) {
              await postResult(id, false, undefined, `Clip not found: ${clipId}`);
              return;
            }
            const nextStart =
              typeof params.startTime === 'number'
                ? Math.max(0, params.startTime)
                : target.startTime;
            const nextTrackIndex =
              typeof params.trackIndex === 'number'
                ? Math.max(0, Math.floor(params.trackIndex))
                : target.trackIndex ?? 0;
            editor.updateClip(
              clipId,
              { startTime: nextStart, trackIndex: nextTrackIndex },
              true
            );
            await postResult(id, true, {
              clipId,
              startTime: nextStart,
              trackIndex: nextTrackIndex,
            });
            return;
          }

          case 'duplicate_clips': {
            if (Array.isArray(params.clipIds) && params.clipIds.length > 0) {
              editor.setSelectedClipIds(params.clipIds.map(String));
            }
            const ok = editor.duplicateSelectedClips();
            if (!ok) {
              await postResult(id, false, undefined, 'No clips selected to duplicate');
              return;
            }
            await postResult(id, true, { duplicated: true });
            return;
          }

          case 'get_graphic_clip_details': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is GraphicClip =>
                c.id === clipId && c.trackType === 'graphics'
            );
            if (!target) {
              await postResult(id, false, undefined, `Graphic clip not found: ${clipId}`);
              return;
            }
            await postResult(id, true, {
              id: target.id,
              name: target.name,
              templateId: target.templateId,
              startTime: target.startTime,
              duration: target.duration,
              trackIndex: target.trackIndex ?? 0,
              layers: target.layers,
              visual: target.visual,
              transform: target.transform,
              animation: target.animation,
              specific: target.specific,
              sfx: target.sfx ?? null,
            });
            return;
          }

          case 'update_graphic_layer': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is GraphicClip =>
                c.id === clipId && c.trackType === 'graphics'
            );
            if (!target) {
              await postResult(id, false, undefined, `Graphic clip not found: ${clipId}`);
              return;
            }
            const layerId = params.layerId ? String(params.layerId) : null;
            const layerIndex =
              typeof params.layerIndex === 'number' ? params.layerIndex : null;
            const idx =
              layerId !== null
                ? target.layers.findIndex((l) => l.id === layerId)
                : layerIndex !== null
                  ? layerIndex
                  : 0;
            if (idx < 0 || idx >= target.layers.length) {
              await postResult(id, false, undefined, 'Graphic layer not found');
              return;
            }
            const patch =
              params.patch && typeof params.patch === 'object'
                ? (params.patch as Partial<GraphicClip['layers'][number]>)
                : {};
            const nextLayers = target.layers.map((l, i) =>
              i === idx ? { ...l, ...patch } : l
            );
            editor.updateClip(clipId, { layers: nextLayers }, true);
            await postResult(id, true, { clipId, layer: nextLayers[idx] });
            return;
          }

          case 'manage_graphic_layer': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is GraphicClip =>
                c.id === clipId && c.trackType === 'graphics'
            );
            if (!target) {
              await postResult(id, false, undefined, `Graphic clip not found: ${clipId}`);
              return;
            }
            const actionName = String(params.action ?? 'add');
            const layerId = params.layerId ? String(params.layerId) : '';
            let nextLayers = [...target.layers];

            if (actionName === 'add') {
              const lType = (params.type ? String(params.type) : 'text') as GraphicClip['layers'][number]['type'];
              const newLayer: GraphicClip['layers'][number] = {
                id: uid('layer'),
                name: String(params.name ?? `New ${lType} layer`),
                type: lType,
                visible: true,
                text: lType === 'text' ? String(params.text ?? 'New Text') : undefined,
                fontFamily: 'Segoe UI',
                fontWeight: 700,
                fontSize: 32,
                color: String(params.color ?? '#ffffff'),
                x: typeof params.x === 'number' ? params.x : 0,
                y: typeof params.y === 'number' ? params.y : 0,
              };
              nextLayers.push(newLayer);
            } else if (actionName === 'remove') {
              if (nextLayers.length <= 1) {
                await postResult(id, false, undefined, 'Cannot remove the last layer');
                return;
              }
              nextLayers = nextLayers.filter((l) => l.id !== layerId);
            } else if (actionName === 'move_up' || actionName === 'move_down') {
              const idx = nextLayers.findIndex((l) => l.id === layerId);
              if (idx >= 0) {
                const swapIdx = actionName === 'move_up' ? idx - 1 : idx + 1;
                if (swapIdx >= 0 && swapIdx < nextLayers.length) {
                  const tmp = nextLayers[idx];
                  nextLayers[idx] = nextLayers[swapIdx];
                  nextLayers[swapIdx] = tmp;
                }
              }
            }
            editor.updateClip(clipId, { layers: nextLayers }, true);
            await postResult(id, true, { clipId, layers: nextLayers });
            return;
          }

          case 'update_graphic_visual': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is GraphicClip =>
                c.id === clipId && c.trackType === 'graphics'
            );
            if (!target) {
              await postResult(id, false, undefined, `Graphic clip not found: ${clipId}`);
              return;
            }
            const visual = {
              ...target.visual,
              ...(params.visual && typeof params.visual === 'object'
                ? (params.visual as Partial<GraphicClip['visual']>)
                : {}),
            };
            editor.updateClip(clipId, { visual }, true);
            await postResult(id, true, { clipId, visual });
            return;
          }

          case 'update_graphic_transform': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is GraphicClip =>
                c.id === clipId && c.trackType === 'graphics'
            );
            if (!target) {
              await postResult(id, false, undefined, `Graphic clip not found: ${clipId}`);
              return;
            }
            const transform = {
              ...target.transform,
              ...(params.transform && typeof params.transform === 'object'
                ? (params.transform as Partial<GraphicClip['transform']>)
                : {}),
            };
            editor.updateClip(clipId, { transform }, true);
            await postResult(id, true, { clipId, transform });
            return;
          }

          case 'update_graphic_animation': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is GraphicClip =>
                c.id === clipId && c.trackType === 'graphics'
            );
            if (!target) {
              await postResult(id, false, undefined, `Graphic clip not found: ${clipId}`);
              return;
            }
            const animation = {
              ...target.animation,
              ...(params.animation && typeof params.animation === 'object'
                ? (params.animation as Partial<GraphicClip['animation']>)
                : {}),
            };
            editor.updateClip(clipId, { animation }, true);
            await postResult(id, true, { clipId, animation });
            return;
          }

          case 'update_graphic_specific': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is GraphicClip =>
                c.id === clipId && c.trackType === 'graphics'
            );
            if (!target) {
              await postResult(id, false, undefined, `Graphic clip not found: ${clipId}`);
              return;
            }
            const specific = {
              ...target.specific,
              ...(params.specific && typeof params.specific === 'object'
                ? (params.specific as Partial<GraphicClip['specific']>)
                : {}),
            };
            editor.updateClip(clipId, { specific }, true);
            await postResult(id, true, { clipId, specific });
            return;
          }

          case 'update_graphic_sfx': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is GraphicClip =>
                c.id === clipId && c.trackType === 'graphics'
            );
            if (!target) {
              await postResult(id, false, undefined, `Graphic clip not found: ${clipId}`);
              return;
            }
            const sfx = {
              enabled: true,
              sfxFile: 'pop.mp3',
              volume: 0.85,
              triggerMode: 'on-start' as const,
              ...(target.sfx ?? {}),
              ...(params.sfx && typeof params.sfx === 'object'
                ? (params.sfx as Partial<NonNullable<GraphicClip['sfx']>>)
                : {}),
            };
            editor.updateClip(clipId, { sfx }, true);
            await postResult(id, true, { clipId, sfx });
            return;
          }

          case 'update_video_clip_properties':
          case 'update_audio_clip_properties':
          case 'update_text_clip_properties': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find((c) => c.id === clipId);
            if (!target) {
              await postResult(id, false, undefined, `Clip not found: ${clipId}`);
              return;
            }
            const props =
              params.properties && typeof params.properties === 'object'
                ? (params.properties as Partial<TimelineClip>)
                : {};
            editor.updateClip(clipId, props, true);
            await postResult(id, true, { clipId, properties: props });
            return;
          }

          case 'find_transcript_matches': {
            const queries = Array.isArray(params.queries)
              ? params.queries.map((q) => String(q).trim().toLowerCase()).filter(Boolean)
              : [];
            const includeFillers = Boolean(params.includeFillers);
            const fillers = ['um', 'uh', 'umm', 'uhh', 'hmm', 'you know', 'basically', 'literally'];
            const searchTerms = Array.from(
              new Set([...queries, ...(includeFillers ? fillers : [])])
            );
            if (searchTerms.length === 0) {
              await postResult(id, false, undefined, 'Provide queries or set includeFillers: true');
              return;
            }

            let segments = Array.isArray(params.segments)
              ? (params.segments as Array<{ start: number; end: number; text: string; words?: Array<{ word: string; start: number; end: number }> }>)
              : null;

            if (!segments) {
              const mode = params.mode === 'english' ? 'english' : 'hinglish';
              const wav = await renderTimelineAudioToWav(editor.clips, editor.mediaAssets);
              if (!wav) {
                await postResult(id, false, undefined, 'No playable audio on timeline');
                return;
              }
              const form = new FormData();
              form.append('file', wav);
              form.append('mode', mode);
              const res = await fetch('/api/transcribe', { method: 'POST', body: form });
              if (!res.ok) {
                await postResult(id, false, undefined, `Transcription error (${res.status})`);
                return;
              }
              const data = (await res.json()) as {
                segments?: Array<{ start: number; end: number; text: string; words?: Array<{ word: string; start: number; end: number }> }>;
              };
              segments = data.segments ?? [];
            }

            const matches: Array<{
              start: number;
              end: number;
              text: string;
              matchedQuery: string;
              clipIds: string[];
            }> = [];

            for (const seg of segments) {
              const words = seg.words ?? [];
              if (words.length > 0) {
                for (const w of words) {
                  const cleanWord = w.word.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim();
                  const hit = searchTerms.find((term) => cleanWord === term);
                  if (hit) {
                    const clipIds = editor.clips
                      .filter((c) => c.startTime < w.end && c.startTime + c.duration > w.start)
                      .map((c) => c.id);
                    matches.push({
                      start: w.start,
                      end: w.end,
                      text: w.word,
                      matchedQuery: hit,
                      clipIds,
                    });
                  }
                }
              } else {
                const lower = seg.text.toLowerCase();
                const hit = searchTerms.find((term) => lower.includes(term));
                if (hit) {
                  const clipIds = editor.clips
                    .filter((c) => c.startTime < seg.end && c.startTime + c.duration > seg.start)
                    .map((c) => c.id);
                  matches.push({
                    start: seg.start,
                    end: seg.end,
                    text: seg.text,
                    matchedQuery: hit,
                    clipIds,
                  });
                }
              }
            }

            await postResult(id, true, { matchCount: matches.length, matches });
            return;
          }

          case 'cut_transcript_ranges': {
            const rawRanges = Array.isArray(params.ranges)
              ? (params.ranges as Array<{ start: number; end: number }>)
              : [];
            const ranges = rawRanges
              .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start + 0.02)
              .sort((a, b) => b.start - a.start);
            if (ranges.length === 0) {
              await postResult(id, false, undefined, 'No valid { start, end } ranges provided');
              return;
            }
            const ripple = params.ripple !== false;
            const targetTypes = new Set<TrackType>(
              Array.isArray(params.trackTypes) && params.trackTypes.length > 0
                ? (params.trackTypes as TrackType[])
                : ['video', 'audio']
            );

            let working = [...editor.clips];
            let cutsApplied = 0;

            for (const range of ranges) {
              const cutDur = range.end - range.start;
              const nextList: TimelineClip[] = [];
              for (const c of working) {
                if (!targetTypes.has(c.trackType)) {
                  if (ripple && c.startTime >= range.end - 0.001) {
                    nextList.push({ ...c, startTime: Math.max(0, c.startTime - cutDur) });
                  } else {
                    nextList.push(c);
                  }
                  continue;
                }
                const cEnd = c.startTime + c.duration;
                if (cEnd <= range.start + 0.01) {
                  nextList.push(c);
                  continue;
                }
                if (c.startTime >= range.end - 0.01) {
                  nextList.push(
                    ripple ? { ...c, startTime: Math.max(0, c.startTime - cutDur) } : c
                  );
                  continue;
                }

                // Overlapping clip
                const cutStart = Math.max(c.startTime, range.start);
                const cutEnd = Math.min(cEnd, range.end);
                const leftDur = cutStart - c.startTime;
                const rightDur = cEnd - cutEnd;
                const speed = c.trackType === 'video' ? c.speed : 1;

                if (leftDur >= MIN_CLIP_DURATION) {
                  nextList.push({ ...c, duration: leftDur });
                }
                if (rightDur >= MIN_CLIP_DURATION) {
                  const rightStart = ripple
                    ? cutStart - (cutStart - c.startTime < MIN_CLIP_DURATION ? cutStart - c.startTime : 0)
                    : cutEnd;
                  nextList.push({
                    ...c,
                    id: leftDur >= MIN_CLIP_DURATION ? uid('clip') : c.id,
                    startTime: Math.max(0, rightStart),
                    duration: rightDur,
                    sourceStart: c.sourceStart + (cutEnd - c.startTime) * speed,
                  });
                }
                cutsApplied += 1;
              }
              working = nextList;
            }

            editor.applyEdit(() => working);
            await postResult(id, true, {
              rangesProcessed: ranges.length,
              cutsApplied,
              resultingClipCount: working.length,
            });
            return;
          }

          case 'keep_only_transcript_ranges':
          case 'reorder_transcript_ranges': {
            const rawRanges = Array.isArray(params.ranges)
              ? (params.ranges as Array<{ start: number; end: number }>)
              : [];
            const orderedRanges =
              action === 'keep_only_transcript_ranges'
                ? [...rawRanges]
                    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start + 0.05)
                    .sort((a, b) => a.start - b.start)
                : rawRanges.filter(
                    (r) => Number.isFinite(r.start) && Number.isFinite(r.end) && r.end > r.start + 0.05
                  );

            if (orderedRanges.length === 0) {
              await postResult(id, false, undefined, 'No valid { start, end } ranges provided');
              return;
            }

            const targetTypes = new Set<TrackType>(
              Array.isArray(params.trackTypes) && params.trackTypes.length > 0
                ? (params.trackTypes as TrackType[])
                : ['video', 'audio']
            );

            const untouched = editor.clips.filter((c) => !targetTypes.has(c.trackType));
            const sourceClips = editor.clips.filter((c) => targetTypes.has(c.trackType));
            const assembled: TimelineClip[] = [];
            let cursor = 0;

            for (const range of orderedRanges) {
              const rangeDur = range.end - range.start;
              for (const c of sourceClips) {
                const cEnd = c.startTime + c.duration;
                const ovStart = Math.max(c.startTime, range.start);
                const ovEnd = Math.min(cEnd, range.end);
                const ovDur = ovEnd - ovStart;
                if (ovDur < MIN_CLIP_DURATION) continue;

                const speed = c.trackType === 'video' ? c.speed : 1;
                assembled.push({
                  ...c,
                  id: uid('clip'),
                  startTime: cursor + (ovStart - range.start),
                  duration: ovDur,
                  sourceStart: c.sourceStart + (ovStart - c.startTime) * speed,
                });
              }
              cursor += rangeDur;
            }

            if (assembled.length === 0) {
              await postResult(id, false, undefined, 'No clips overlapped the specified ranges');
              return;
            }

            const nextClips = [...untouched, ...assembled];
            editor.applyEdit(() => nextClips);
            await postResult(id, true, {
              rangesCount: orderedRanges.length,
              createdClips: assembled.length,
              newDuration: Number(cursor.toFixed(2)),
            });
            return;
          }

          case 'list_visual_clips': {
            const mediaTypeFilter = params.mediaType ? String(params.mediaType) : null;
            const assetMap = new Map(editor.mediaAssets.map((a) => [a.id, a]));
            const visuals = editor.clips
              .filter((c): c is VideoClip => c.trackType === 'video')
              .map((c) => {
                const asset = assetMap.get(c.mediaId);
                const isGif = Boolean(
                  asset &&
                    (asset.mimeType === 'image/gif' ||
                      asset.name.toLowerCase().endsWith('.gif'))
                );
                const kind = isGif ? 'gif' : c.mediaType;
                return {
                  id: c.id,
                  name: c.name,
                  mediaId: c.mediaId,
                  mediaType: c.mediaType,
                  kind,
                  isGif,
                  startTime: c.startTime,
                  duration: c.duration,
                  trackIndex: c.trackIndex ?? 0,
                  x: c.x,
                  y: c.y,
                  scale: c.scale,
                  rotate: c.rotate,
                  cropTop: c.cropTop,
                  cropRight: c.cropRight,
                  cropBottom: c.cropBottom,
                  cropLeft: c.cropLeft,
                  speed: c.speed,
                  volume: c.volume,
                  brightness: c.brightness,
                  contrast: c.contrast,
                };
              })
              .filter((v) => (!mediaTypeFilter ? true : v.kind === mediaTypeFilter));
            await postResult(id, true, { count: visuals.length, clips: visuals });
            return;
          }

          case 'transform_visual_clip': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is VideoClip => c.id === clipId && c.trackType === 'video'
            );
            if (!target) {
              await postResult(id, false, undefined, `Visual clip not found: ${clipId}`);
              return;
            }
            const patch: Partial<VideoClip> = params.reset
              ? {
                  x: 0,
                  y: 0,
                  scale: 1,
                  rotate: 0,
                  cropTop: 0,
                  cropRight: 0,
                  cropBottom: 0,
                  cropLeft: 0,
                }
              : {
                  ...(typeof params.x === 'number' ? { x: params.x } : {}),
                  ...(typeof params.y === 'number' ? { y: params.y } : {}),
                  ...(typeof params.scale === 'number' ? { scale: params.scale } : {}),
                  ...(typeof params.rotate === 'number' ? { rotate: params.rotate } : {}),
                  ...(typeof params.cropTop === 'number' ? { cropTop: params.cropTop } : {}),
                  ...(typeof params.cropRight === 'number' ? { cropRight: params.cropRight } : {}),
                  ...(typeof params.cropBottom === 'number' ? { cropBottom: params.cropBottom } : {}),
                  ...(typeof params.cropLeft === 'number' ? { cropLeft: params.cropLeft } : {}),
                };
            editor.updateClip(clipId, patch, true);
            await postResult(id, true, { clipId, patch });
            return;
          }

          case 'adjust_visual_color': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is VideoClip => c.id === clipId && c.trackType === 'video'
            );
            if (!target) {
              await postResult(id, false, undefined, `Visual clip not found: ${clipId}`);
              return;
            }
            const patch: Partial<VideoClip> = {
              ...(typeof params.brightness === 'number'
                ? { brightness: Math.max(0.2, Math.min(2, params.brightness)) }
                : {}),
              ...(typeof params.contrast === 'number'
                ? { contrast: Math.max(0.2, Math.min(2, params.contrast)) }
                : {}),
            };
            editor.updateClip(clipId, patch, true);
            await postResult(id, true, { clipId, patch });
            return;
          }

          case 'set_video_speed_and_audio': {
            const clipId = String(params.clipId ?? '');
            const target = editor.clips.find(
              (c): c is VideoClip => c.id === clipId && c.trackType === 'video'
            );
            if (!target) {
              await postResult(id, false, undefined, `Video clip not found: ${clipId}`);
              return;
            }
            const allowedSpeeds = [0.5, 1, 1.5, 2] as const;
            const nextSpeed =
              typeof params.speed === 'number' &&
              (allowedSpeeds as readonly number[]).includes(params.speed)
                ? (params.speed as VideoClip['speed'])
                : target.speed;
            const nextVol =
              typeof params.volume === 'number'
                ? Math.max(0, Math.min(2, params.volume))
                : target.volume;
            const newDur =
              nextSpeed !== target.speed
                ? Math.max(MIN_CLIP_DURATION, (target.duration * target.speed) / nextSpeed)
                : target.duration;
            editor.updateClip(
              clipId,
              { speed: nextSpeed, volume: nextVol, duration: newDur },
              true
            );
            await postResult(id, true, {
              clipId,
              speed: nextSpeed,
              volume: nextVol,
              duration: newDur,
            });
            return;
          }

          case 'add_overlay_media': {
            let asset = params.mediaId
              ? editor.mediaAssets.find((a) => a.id === String(params.mediaId))
              : undefined;
            if (!asset && params.fileName) {
              const all = await fetchCustomAssets();
              const q = String(params.fileName);
              const pool = [...all.gifs, ...all.media];
              const found = pool.find(
                (a) =>
                  a.fileName === q ||
                  a.name.toLowerCase() === q.toLowerCase() ||
                  a.id === q
              );
              if (found) {
                const file = await fetchCustomAssetAsFile(found);
                const created = await editor.addMediaFiles([file]);
                asset = created[0];
              }
            }
            if (!asset || asset.type === 'audio') {
              await postResult(
                id,
                false,
                undefined,
                'Visual media asset (gif, image, or video) not found'
              );
              return;
            }
            const startTime =
              typeof params.startTime === 'number' ? Math.max(0, params.startTime) : editor.playhead;
            const trackIndex =
              typeof params.trackIndex === 'number' ? Math.max(1, Math.floor(params.trackIndex)) : 1;
            const duration =
              typeof params.duration === 'number'
                ? Math.max(MIN_CLIP_DURATION, params.duration)
                : asset.type === 'image'
                  ? 4
                  : asset.duration;
            const newClip: VideoClip = {
              id: uid('clip'),
              trackType: 'video',
              trackIndex,
              mediaId: asset.id,
              mediaType: asset.type,
              name: asset.name,
              startTime,
              duration,
              sourceStart: 0,
              sourceDuration: asset.type === 'image' ? 600 : asset.duration,
              scale: typeof params.scale === 'number' ? params.scale : 0.45,
              x: typeof params.x === 'number' ? params.x : 0,
              y: typeof params.y === 'number' ? params.y : 0,
              cropTop: 0,
              cropRight: 0,
              cropBottom: 0,
              cropLeft: 0,
              rotate: typeof params.rotate === 'number' ? params.rotate : 0,
              volume: 1,
              speed: 1,
              brightness: 1,
              contrast: 1,
            };
            editor.addTrack('video');
            editor.applyEdit((prev) => [...prev, newClip]);
            editor.setSelectedClipId(newClip.id);
            await postResult(id, true, {
              clipId: newClip.id,
              name: newClip.name,
              mediaType: newClip.mediaType,
              startTime,
              duration,
              trackIndex,
            });
            return;
          }

          case 'apply_style_to_all_text': {
            const sourceClipId = String(params.sourceClipId ?? '');
            editor.applyStyleToAllTextClips(sourceClipId);
            await postResult(id, true, { sourceClipId });
            return;
          }

          case 'undo': {
            if (!editor.canUndo) {
              await postResult(id, false, undefined, 'Nothing to undo');
              return;
            }
            editor.undo();
            await postResult(id, true, { undone: true });
            return;
          }

          case 'redo': {
            if (!editor.canRedo) {
              await postResult(id, false, undefined, 'Nothing to redo');
              return;
            }
            editor.redo();
            await postResult(id, true, { redone: true });
            return;
          }

          case 'open_export_modal': {
            const open = params.open !== false;
            opts.onSetExportOpen(open);
            await postResult(id, true, { exportOpen: open });
            return;
          }

          default:
            await postResult(id, false, undefined, `Unknown action: ${action}`);
        }
      } catch (err) {
        await postResult(
          id,
          false,
          undefined,
          err instanceof Error ? err.message : String(err)
        );
      }
    };

    const connect = () => {
      if (closed) return;
      source = new EventSource(`${BRIDGE_URL}/events`);
      source.addEventListener('hello', () => {
        const snapshot = serializeState(latestRef.current);
        void fetch(`${BRIDGE_URL}/state`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(snapshot),
        }).catch(() => {});
      });
      source.addEventListener('command', (event) => {
        try {
          const payload = JSON.parse((event as MessageEvent).data) as {
            id: string;
            action: string;
            params?: Record<string, unknown>;
          };
          void handleCommand(payload.id, payload.action, payload.params ?? {});
        } catch {
          // ignore malformed command
        }
      });
      source.onerror = () => {
        source?.close();
        source = null;
        if (!closed && reconnectTimer === null) {
          reconnectTimer = window.setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, 2000);
        }
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      source?.close();
    };
  }, []);
}
