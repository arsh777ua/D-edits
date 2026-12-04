import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const BRIDGE_URL =
  (process.env.DEDITS_BRIDGE_URL || process.env.CUTLITE_BRIDGE_URL)?.replace(/\/+$/, '') ||
  'http://127.0.0.1:8766';

async function bridgeRequest<T = unknown>(
  path: string,
  init?: RequestInit
): Promise<T> {
  let resp: Response;
  try {
    resp = await fetch(`${BRIDGE_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    throw new Error(
      `Cannot reach D-EDITS Bridge at ${BRIDGE_URL}. Make sure D-EDITS is running (npm run dev or start.bat). Original error: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    error?: string;
    result?: T;
  } & T;

  if (!resp.ok || data.ok === false) {
    throw new Error(data.error || `Bridge request failed with HTTP ${resp.status}`);
  }
  return data;
}

async function sendEditorCommand(
  action: string,
  params: Record<string, unknown> = {},
  timeoutMs = 30000
): Promise<unknown> {
  const res = await bridgeRequest<{ ok: boolean; result: unknown }>('/command', {
    method: 'POST',
    body: JSON.stringify({ action, params, timeoutMs }),
  });
  return res.result;
}

function jsonText(data: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

function errorText(err: unknown) {
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: err instanceof Error ? err.message : String(err),
      },
    ],
  };
}

const server = new McpServer({
  name: 'd-edits-video-editor',
  version: '1.0.0',
});

// 1. Inspect editor state
server.tool(
  'get_editor_state',
  'Get the live state of the D-EDITS video editor (active project, screen, playhead, tracks, media assets, timeline clips, and saved projects).',
  {},
  async () => {
    try {
      const health = await bridgeRequest<{
        connectedBrowsers: number;
        hasState: boolean;
      }>('/health');
      if (health.connectedBrowsers > 0) {
        const state = await sendEditorCommand('get_state');
        return jsonText({ connected: true, state });
      }
      const cached = await bridgeRequest<{ connected: boolean; state: unknown }>('/state');
      return jsonText({
        connected: false,
        message:
          'No D-EDITS browser tab is currently connected. Open D-EDITS in your browser (e.g. http://localhost:5173).',
        lastKnownState: cached.state,
      });
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'list_projects',
  'List all saved D-EDITS projects.',
  {},
  async () => {
    try {
      const result = await sendEditorCommand('list_projects');
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 2. Project management
server.tool(
  'create_project',
  'Create a new D-EDITS video project and open it in the editor.',
  {
    name: z.string().optional().describe('Project name (default: "AI Video Project")'),
    width: z.number().int().positive().optional().describe('Canvas width in px (e.g. 1920 or 1080)'),
    height: z.number().int().positive().optional().describe('Canvas height in px (e.g. 1080 or 1920)'),
    fps: z.enum(['24', '25', '30', '50', '60']).optional().describe('Frames per second'),
    resolutionPreset: z
      .enum(['360p', '480p', '720p', '1080p', '1440p', '2160p', 'custom'])
      .optional(),
    aspectRatioPreset: z
      .enum(['16:9', '9:16', '1:1', '4:5', '21:9', 'custom'])
      .optional(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('create_project', {
        ...args,
        fps: args.fps ? Number(args.fps) : undefined,
      });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'open_project',
  'Open an existing saved D-EDITS project by its ID.',
  {
    projectId: z.string().describe('Project ID from list_projects or get_editor_state'),
  },
  async ({ projectId }) => {
    try {
      const result = await sendEditorCommand('open_project', { projectId });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'update_project_settings',
  'Update the active project name, resolution, or frame rate.',
  {
    name: z.string().optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    fps: z.enum(['24', '25', '30', '50', '60']).optional(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('update_project_settings', {
        ...args,
        fps: args.fps ? Number(args.fps) : undefined,
      });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 3. Media library
server.tool(
  'import_media_from_path',
  'Import a local video, audio, or image file from disk into the D-EDITS Media Library.',
  {
    filePath: z.string().describe('Absolute or relative path to the local media file'),
    addToTimeline: z
      .boolean()
      .optional()
      .describe('If true, immediately place the imported media onto the timeline'),
    startTime: z
      .number()
      .min(0)
      .optional()
      .describe('Timeline start time in seconds (when addToTimeline is true)'),
    trackIndex: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Track index (0 = base layer, 1+ = overlay)'),
  },
  async ({ filePath, addToTimeline, startTime, trackIndex }) => {
    try {
      const reg = await bridgeRequest<{
        url: string;
        name: string;
        mimeType: string;
        size: number;
      }>('/media/register', {
        method: 'POST',
        body: JSON.stringify({ filePath }),
      });

      const asset = (await sendEditorCommand(
        'import_media_url',
        {
          url: reg.url,
          name: reg.name,
          mimeType: reg.mimeType,
        },
        120000
      )) as { id: string };

      let timelineResult: unknown = undefined;
      if (addToTimeline && asset?.id) {
        timelineResult = await sendEditorCommand('add_media_to_timeline', {
          assetId: asset.id,
          startTime,
          trackIndex: trackIndex ?? 0,
        });
      }

      return jsonText({ asset, timelineResult });
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'remove_media',
  'Remove a media asset from the Media Library and delete all timeline clips using it.',
  {
    assetId: z.string().describe('Media asset ID'),
  },
  async ({ assetId }) => {
    try {
      const result = await sendEditorCommand('remove_media', { assetId });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 4. Timeline & Clips
server.tool(
  'add_media_to_timeline',
  'Add an imported media asset to the timeline.',
  {
    assetId: z.string().describe('Media asset ID from get_editor_state'),
    startTime: z
      .number()
      .min(0)
      .optional()
      .describe('Start time in seconds (defaults to end of the target track)'),
    trackIndex: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Track index (default 0)'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('add_media_to_timeline', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'add_text_clip',
  'Add a text overlay clip to the timeline.',
  {
    text: z.string().describe('Text content to display'),
    startTime: z.number().min(0).optional().describe('Start time in seconds (defaults to playhead)'),
    duration: z.number().min(0.2).optional().describe('Duration in seconds (default 4)'),
    trackIndex: z.number().int().min(0).optional().describe('Text track index (default 0)'),
    fontSize: z.number().min(8).max(300).optional().describe('Font size in px (default 42)'),
    color: z.string().optional().describe('Text hex color (default "#ffffff")'),
    fontFamily: z.string().optional().describe('CSS font family'),
    x: z.number().min(-50).max(50).optional().describe('Horizontal offset % from center (-50 to 50)'),
    y: z.number().min(-50).max(50).optional().describe('Vertical offset % from center (-50 to 50, default 25)'),
    bold: z.boolean().optional(),
    outlineColor: z.string().optional(),
    outlineWidth: z.number().min(0).max(12).optional(),
    bgColor: z.string().optional(),
    bgOpacity: z.number().min(0).max(1).optional(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('add_text_clip', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'add_caption_clips',
  'Add timed caption clips to the Captions track with optional animated templates.',
  {
    segments: z
      .array(
        z.object({
          start: z.number().min(0),
          end: z.number().min(0),
          text: z.string(),
          words: z
            .array(
              z.object({
                word: z.string(),
                start: z.number().min(0),
                end: z.number().min(0),
              })
            )
            .optional(),
        })
      )
      .min(1),
    style: z
      .object({
        fontSize: z.number().optional(),
        color: z.string().optional(),
        y: z.number().min(-50).max(50).optional(),
        fontFamily: z.string().optional(),
        captionTemplate: z
          .enum([
            'none',
            'one-word-pop',
            'one-word-box',
            'phrase-box',
            'phrase-clean',
            'phrase-highlight',
            'phrase-highlight-box',
            'neon-glow',
            'typewriter-wave',
          ])
          .optional(),
        highlightColor: z.string().optional(),
        bgColor: z.string().optional(),
        bgOpacity: z.number().min(0).max(1).optional(),
        outlineWidth: z.number().min(0).max(12).optional(),
      })
      .optional(),
    trackIndex: z.number().int().min(0).optional(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('add_caption_clips', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'update_clip',
  'Update properties of an existing timeline clip (timing, trim, transform, crop, speed, volume, color, fades, or text style).',
  {
    clipId: z.string().describe('ID of the clip to update'),
    patch: z
      .object({
        name: z.string().optional(),
        startTime: z.number().min(0).optional(),
        duration: z.number().min(0.2).optional(),
        sourceStart: z.number().min(0).optional(),
        trackIndex: z.number().int().min(0).optional(),
        // Video transform & adjustments
        scale: z.number().min(0.1).max(3).optional(),
        x: z.number().min(-100).max(100).optional(),
        y: z.number().min(-100).max(100).optional(),
        rotate: z.number().min(-180).max(180).optional(),
        cropTop: z.number().min(0).max(45).optional(),
        cropRight: z.number().min(0).max(45).optional(),
        cropBottom: z.number().min(0).max(45).optional(),
        cropLeft: z.number().min(0).max(45).optional(),
        volume: z.number().min(0).max(2).optional(),
        speed: z.union([z.literal(0.5), z.literal(1), z.literal(1.5), z.literal(2)]).optional(),
        brightness: z.number().min(0.2).max(2).optional(),
        contrast: z.number().min(0.2).max(2).optional(),
        // Audio fades
        fadeIn: z.number().min(0).optional(),
        fadeOut: z.number().min(0).optional(),
        // Text / Captions
        text: z.string().optional(),
        fontSize: z.number().min(8).max(300).optional(),
        color: z.string().optional(),
        fontFamily: z.string().optional(),
        bold: z.boolean().optional(),
        outlineColor: z.string().optional(),
        outlineWidth: z.number().min(0).max(12).optional(),
        shadowColor: z.string().optional(),
        shadowBlur: z.number().min(0).max(24).optional(),
        captionTemplate: z
          .enum([
            'none',
            'one-word-pop',
            'one-word-box',
            'phrase-box',
            'phrase-clean',
            'phrase-highlight',
            'phrase-highlight-box',
            'neon-glow',
            'typewriter-wave',
          ])
          .optional(),
        highlightColor: z.string().optional(),
        bgColor: z.string().optional(),
        bgOpacity: z.number().min(0).max(1).optional(),
        // Motion Graphics (partial objects are merged with existing clip properties)
        presetName: z.string().optional(),
        layers: z.array(z.record(z.string(), z.unknown())).optional(),
        visual: z.record(z.string(), z.unknown()).optional(),
        transform: z.record(z.string(), z.unknown()).optional(),
        animation: z.record(z.string(), z.unknown()).optional(),
        specific: z.record(z.string(), z.unknown()).optional(),
        sfx: z.record(z.string(), z.unknown()).optional(),
      })
      .describe('Fields to update on the clip'),
  },
  async ({ clipId, patch }) => {
    try {
      const result = await sendEditorCommand('update_clip', { clipId, patch });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'split_clip',
  'Split a timeline clip into two clips at the given timeline time (seconds).',
  {
    clipId: z.string().describe('Clip ID to split'),
    time: z.number().min(0).describe('Timeline time in seconds where the cut should occur'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('split_clip', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'ripple_delete_left',
  'Split a clip at `time`, delete the portion before `time`, and shift subsequent clips on that track left.',
  {
    clipId: z.string(),
    time: z.number().min(0),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('ripple_delete_left', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'ripple_delete_right',
  'Split a clip at `time`, delete the portion after `time`, and shift subsequent clips on that track left.',
  {
    clipId: z.string(),
    time: z.number().min(0),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('ripple_delete_right', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'delete_clips',
  'Delete one or more clips from the timeline by ID (or delete currently selected clips if omitted).',
  {
    clipIds: z.array(z.string()).optional(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('delete_clips', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'apply_style_to_all_text',
  'Copy the font, color, position, and template styling from a text/caption clip to all other clips of the same trackType.',
  {
    sourceClipId: z.string(),
  },
  async ({ sourceClipId }) => {
    try {
      const result = await sendEditorCommand('apply_style_to_all_text', { sourceClipId });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 5. Motion Graphics, SFX & Silence Removal
server.tool(
  'list_graphic_presets',
  'List all built-in and custom motion graphic presets/templates available in D-EDITS.',
  {},
  async () => {
    try {
      const result = await sendEditorCommand('list_graphic_presets');
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'add_graphic_clip',
  'Add a motion graphic clip to the Graphics track from a presetId or templateId (use list_graphic_presets to see available IDs and customizable properties).',
  {
    presetId: z.string().optional().describe('Preset ID (e.g. "tpl-moving-grid-pop-text")'),
    templateId: z.string().optional().describe('Template ID (e.g. "moving-grid-counter", "cinematic-title-reveal")'),
    startTime: z.number().min(0).optional().describe('Start time in seconds (defaults to playhead)'),
    duration: z.number().min(0.2).optional().describe('Duration in seconds'),
    trackIndex: z.number().int().min(0).optional().describe('Graphics track index (default 0)'),
    layers: z.array(z.record(z.string(), z.unknown())).optional().describe('Override layers array'),
    visual: z.record(z.string(), z.unknown()).optional().describe('Partial visual style overrides'),
    transform: z.record(z.string(), z.unknown()).optional().describe('Partial transform overrides'),
    animation: z.record(z.string(), z.unknown()).optional().describe('Partial animation overrides'),
    specific: z.record(z.string(), z.unknown()).optional().describe('Template-specific overrides (e.g. countFrom, countTo, gridSize)'),
    sfx: z.record(z.string(), z.unknown()).optional().describe('Sound effect overrides (enabled, sfxFile, volume, triggerMode, delay)'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('add_graphic_clip', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'save_graphic_preset',
  'Save an existing GraphicClip on the timeline as a reusable custom graphic preset.',
  {
    clipId: z.string().describe('ID of the graphic clip to save'),
    name: z.string().describe('Name for the saved custom preset'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('save_graphic_preset', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'delete_graphic_preset',
  'Delete a custom saved graphic preset by ID.',
  {
    presetId: z.string().describe('Custom preset ID to delete'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('delete_graphic_preset', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'list_sfx',
  'List all built-in sound effects (SFX) available for motion graphics.',
  {},
  async () => {
    try {
      const result = await sendEditorCommand('list_sfx');
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'remove_silence',
  'Automatically detect and remove silent pauses from a specific video/audio clip, or from ALL clips on the timeline when clipId is omitted or "all".',
  {
    clipId: z
      .string()
      .optional()
      .describe('ID of the video/audio clip to process, or omit / pass "all" to process every clip on the timeline'),
    thresholdDb: z
      .number()
      .min(-60)
      .max(-10)
      .optional()
      .describe('Volume threshold in dB below which audio is treated as silence (default -40)'),
    minSilenceSec: z
      .number()
      .min(0.1)
      .max(2.0)
      .optional()
      .describe('Minimum silence duration in seconds to cut (default 0.5)'),
    paddingSec: z
      .number()
      .min(0)
      .max(0.5)
      .optional()
      .describe('Padding in seconds kept around speech (default 0.3)'),
    rippleCloseGaps: z
      .boolean()
      .optional()
      .describe('If true, close gaps between remaining speech segments (default true)'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('remove_silence', args, 90000);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 6. Tracks, Transport, History, Export
server.tool(
  'manage_track',
  'Add or remove a timeline track.',
  {
    action: z.enum(['add', 'remove']),
    type: z.enum(['video', 'audio', 'text', 'captions', 'graphics']),
    index: z.number().int().min(0).optional().describe('Required when action is "remove"'),
  },
  async ({ action, type, index }) => {
    try {
      const result = await sendEditorCommand(
        action === 'add' ? 'add_track' : 'remove_track',
        { type, index }
      );
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'set_playhead',
  'Seek the timeline playhead to a specific time in seconds.',
  {
    time: z.number().min(0),
  },
  async ({ time }) => {
    try {
      const result = await sendEditorCommand('set_playhead', { time });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'set_playback',
  'Play or pause preview playback in the editor.',
  {
    playing: z.boolean(),
  },
  async ({ playing }) => {
    try {
      const result = await sendEditorCommand('set_playback', { playing });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'select_clips',
  'Select specific clips on the timeline.',
  {
    clipIds: z.array(z.string()),
  },
  async ({ clipIds }) => {
    try {
      const result = await sendEditorCommand('select_clips', { clipIds });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'undo',
  'Undo the most recent timeline edit.',
  {},
  async () => {
    try {
      const result = await sendEditorCommand('undo');
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'redo',
  'Redo the most recently undone timeline edit.',
  {},
  async () => {
    try {
      const result = await sendEditorCommand('redo');
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'open_export_modal',
  'Open or close the video Export modal in the D-EDITS UI.',
  {
    open: z.boolean().optional().default(true),
  },
  async ({ open }) => {
    try {
      const result = await sendEditorCommand('open_export_modal', { open });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 7. New Timeline Cleanup, Gaps, Custom Assets, Transcription, Compound Clips & Render
server.tool(
  'remove_empty_tracks',
  'Remove all empty layers/tracks from the timeline (keeps one fallback track if the entire timeline is empty).',
  {},
  async () => {
    try {
      const result = await sendEditorCommand('remove_empty_tracks');
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'list_timeline_gaps',
  'List all blank spaces (gaps) on the timeline, including leading gaps and between-clip gaps.',
  {
    trackType: z
      .enum(['video', 'audio', 'text', 'captions', 'graphics'])
      .optional()
      .describe('Optional track type filter'),
    trackIndex: z.number().int().min(0).optional().describe('Optional track index filter'),
    betweenClipsOnly: z
      .boolean()
      .optional()
      .describe('If true, exclude leading gaps before the first clip on each track'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('list_timeline_gaps', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'delete_timeline_gaps',
  'Ripple-close blank spaces (gaps) on the timeline by gapIds, or delete all between-clip gaps.',
  {
    gapIds: z
      .array(z.string())
      .optional()
      .describe('Specific gap IDs from list_timeline_gaps to delete'),
    allBetweenClips: z
      .boolean()
      .optional()
      .default(true)
      .describe('When gapIds is omitted, delete all between-clip gaps (default true)'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('delete_timeline_gaps', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'list_custom_assets',
  'List custom assets from the Assets Library (custom assets/sfx, media, gifs, music).',
  {
    category: z
      .enum(['sfx', 'media', 'gifs', 'music'])
      .optional()
      .describe('Optional category filter'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('list_custom_assets', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'import_custom_asset',
  'Import a custom asset from the Assets Library (sfx, media, gifs, music) into the project and optionally add it to the timeline.',
  {
    fileName: z.string().describe('File name or asset name from list_custom_assets'),
    category: z
      .enum(['sfx', 'media', 'gifs', 'music'])
      .optional()
      .describe('Optional category hint'),
    addToTimeline: z
      .boolean()
      .optional()
      .default(true)
      .describe('Whether to immediately place the asset on the timeline (default true)'),
    startTime: z
      .number()
      .min(0)
      .optional()
      .describe('Timeline start time in seconds (defaults to end of track)'),
    trackIndex: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe('Target track layer index (default 0)'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('import_custom_asset', args, 60000);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'transcribe_timeline',
  'Transcribe the timeline audio (or specific clipIds) using Whisper and return timestamped segments.',
  {
    mode: z
      .enum(['hinglish', 'english'])
      .optional()
      .default('hinglish')
      .describe('Transcription language mode (default hinglish)'),
    clipIds: z
      .array(z.string())
      .optional()
      .describe('Optional subset of timeline clip IDs to transcribe; omit to transcribe the whole timeline'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('transcribe_timeline', args, 120000);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'create_compound_clip',
  'Group selected clips (or specified clipIds) into a single Compound Clip on the timeline.',
  {
    clipIds: z
      .array(z.string())
      .optional()
      .describe('Clip IDs to group into a compound clip; defaults to current timeline selection'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('create_compound_clip', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'uncompound_clip',
  'Expand a Compound Clip back into its individual editable clips on the timeline.',
  {
    clipId: z
      .string()
      .optional()
      .describe('ID of the compound clip to expand; defaults to currently selected clip'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('uncompound_clip', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'render_timeline',
  'Pre-render the whole timeline (default) or a selected clip/compound clip for smoother preview playback.',
  {
    scope: z
      .enum(['timeline', 'selected'])
      .optional()
      .default('timeline')
      .describe('Render "timeline" (whole timeline, default) or "selected" (specific clip/compound)'),
    clipId: z
      .string()
      .optional()
      .describe('Optional clipId when scope is "selected"; defaults to currently selected clip'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('render_timeline', args, 180000);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 8. Precision Trimming, Cutting, Moving, Duplicating
server.tool(
  'trim_clip',
  'Trim the start and/or end of a clip with optional ripple shift of subsequent clips on the same track.',
  {
    clipId: z.string(),
    newStartTime: z.number().min(0).optional().describe('Explicit new timeline startTime in seconds'),
    newDuration: z.number().min(0.2).optional().describe('Explicit new duration in seconds'),
    trimStartDelta: z.number().optional().describe('Shift start edge by delta seconds (+ trims inward, - extends outward)'),
    trimEndDelta: z.number().optional().describe('Shift end edge by delta seconds (+ extends, - trims inward)'),
    ripple: z.boolean().optional().default(false).describe('If true, shift subsequent clips on the same track when trimming end'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('trim_clip', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'cut_clip_range',
  'Remove an unnecessary time range [rangeStart, rangeEnd] (in timeline seconds) from inside a clip and ripple-close the gap.',
  {
    clipId: z.string(),
    rangeStart: z.number().min(0).describe('Timeline start time (seconds) of the unwanted section'),
    rangeEnd: z.number().min(0).describe('Timeline end time (seconds) of the unwanted section'),
    ripple: z.boolean().optional().default(true).describe('If true, close the cut gap and shift subsequent clips left (default true)'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('cut_clip_range', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'move_clip',
  'Move a clip to a new timeline startTime and/or trackIndex.',
  {
    clipId: z.string(),
    startTime: z.number().min(0).optional(),
    trackIndex: z.number().int().min(0).optional(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('move_clip', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'duplicate_clips',
  'Duplicate specified clipIds (or current timeline selection) immediately after their span.',
  {
    clipIds: z.array(z.string()).optional(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('duplicate_clips', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'set_timeline_zoom',
  'Set the timeline zoom level in pixels per second (10 to 160).',
  {
    zoom: z.number().min(10).max(160),
  },
  async ({ zoom }) => {
    try {
      const result = await sendEditorCommand('set_zoom', { zoom });
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 9. Granular Graphics Template Editing
server.tool(
  'get_graphic_clip_details',
  'Get the full breakdown of a GraphicClip (layers, visual style, transform, animation, specific settings, and SFX).',
  {
    clipId: z.string(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('get_graphic_clip_details', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'update_graphic_layer',
  'Edit a single layer inside a GraphicClip by layerId or layerIndex (text, font, color, position, scale, opacity, visibility, etc.).',
  {
    clipId: z.string(),
    layerId: z.string().optional(),
    layerIndex: z.number().int().min(0).optional(),
    patch: z.record(z.string(), z.unknown()).describe('Layer properties to update (text, visible, fontFamily, fontWeight, fontSize, letterSpacing, lineHeight, color, bgColor, bgOpacity, x, y, scale, rotation, opacity, delay)'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('update_graphic_layer', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'manage_graphic_layer',
  'Add, remove, or reorder layers inside a GraphicClip.',
  {
    clipId: z.string(),
    action: z.enum(['add', 'remove', 'move_up', 'move_down']),
    layerId: z.string().optional().describe('Required for remove, move_up, move_down'),
    type: z.enum(['text', 'shape', 'media', 'icon', 'doodle', 'window']).optional().describe('Layer type when adding'),
    name: z.string().optional(),
    text: z.string().optional(),
    color: z.string().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('manage_graphic_layer', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'update_graphic_visual',
  'Update visual style of a GraphicClip (backgroundColor, backgroundOpacity, primaryColor, secondaryColor, gradientEnabled, strokeColor, strokeWidth, borderRadius, shadowBlur, glowIntensity, opacity, blendMode, texture).',
  {
    clipId: z.string(),
    visual: z.record(z.string(), z.unknown()),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('update_graphic_visual', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'update_graphic_transform',
  'Update transform & crop of a GraphicClip (x, y, width, height, scaleX, scaleY, rotation, alignH, alignV, cropTop, cropRight, cropBottom, cropLeft).',
  {
    clipId: z.string(),
    transform: z.record(z.string(), z.unknown()),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('update_graphic_transform', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'update_graphic_animation',
  'Update entrance, exit, loop, duration, speed, easing, direction, and stagger of a GraphicClip.',
  {
    clipId: z.string(),
    animation: z.record(z.string(), z.unknown()),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('update_graphic_animation', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'update_graphic_specific',
  'Update template-specific parameters of a GraphicClip (e.g. gridSize, countFrom, countTo, countDuration, letterboxBars, neonGlow, hudLabel, channelOffset, windowTheme, etc.).',
  {
    clipId: z.string(),
    specific: z.record(z.string(), z.unknown()),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('update_graphic_specific', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'update_graphic_sfx',
  'Configure synced SFX on a GraphicClip (enabled, sfxFile, sfxName, volume, delay, triggerMode: "on-start" | "per-word" | "on-target").',
  {
    clipId: z.string(),
    sfx: z.record(z.string(), z.unknown()),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('update_graphic_sfx', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 10. Dedicated Video, Audio & Text Property Editors
server.tool(
  'update_video_clip_properties',
  'Update VideoClip properties (scale, x, y, rotate, cropTop, cropRight, cropBottom, cropLeft, volume, speed, brightness, contrast).',
  {
    clipId: z.string(),
    properties: z.record(z.string(), z.unknown()),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('update_video_clip_properties', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'update_audio_clip_properties',
  'Update AudioClip properties (volume, fadeIn, fadeOut).',
  {
    clipId: z.string(),
    properties: z.record(z.string(), z.unknown()),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('update_audio_clip_properties', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'update_text_clip_properties',
  'Update Text or Caption clip properties (text, fontSize, color, fontFamily, x, y, bold, outlineColor, outlineWidth, shadowColor, shadowBlur, captionTemplate, highlightColor, bgColor, bgOpacity).',
  {
    clipId: z.string(),
    properties: z.record(z.string(), z.unknown()),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('update_text_clip_properties', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 11. Transcript-Driven CLI Video Editing Tools
server.tool(
  'find_transcript_matches',
  'Search the video transcript (or run transcription) for specific words/phrases or common filler words, returning matching timeline [start, end] ranges and clipIds.',
  {
    queries: z
      .array(z.string())
      .optional()
      .describe('Words or phrases to locate in the transcript'),
    includeFillers: z
      .boolean()
      .optional()
      .default(false)
      .describe('If true, also detect common filler words (um, uh, basically, you know, etc.)'),
    mode: z
      .enum(['hinglish', 'english'])
      .optional()
      .default('hinglish')
      .describe('Transcription language mode when segments are not provided'),
    segments: z
      .array(z.record(z.string(), z.unknown()))
      .optional()
      .describe('Optional pre-fetched segments from transcribe_timeline to avoid re-transcribing'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('find_transcript_matches', args, 120000);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'cut_transcript_ranges',
  'Batch-remove multiple unwanted [start, end] transcript time ranges across timeline video/audio clips and ripple-close all gaps cleanly.',
  {
    ranges: z
      .array(
        z.object({
          start: z.number().min(0),
          end: z.number().min(0),
        })
      )
      .describe('List of timeline { start, end } ranges in seconds to cut out'),
    ripple: z
      .boolean()
      .optional()
      .default(true)
      .describe('Ripple-close gaps after cutting (default true)'),
    trackTypes: z
      .array(z.enum(['video', 'audio', 'text', 'captions', 'graphics']))
      .optional()
      .describe('Track types to cut (defaults to ["video", "audio"])'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('cut_transcript_ranges', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'keep_only_transcript_ranges',
  'Keep ONLY the specified [start, end] transcript highlight ranges from video/audio clips, removing everything else and packing them sequentially from 0s.',
  {
    ranges: z
      .array(
        z.object({
          start: z.number().min(0),
          end: z.number().min(0),
        })
      )
      .describe('List of timeline { start, end } ranges in seconds to keep'),
    trackTypes: z
      .array(z.enum(['video', 'audio']))
      .optional()
      .describe('Track types to assemble (defaults to ["video", "audio"])'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('keep_only_transcript_ranges', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'reorder_transcript_ranges',
  'Reorder video/audio sections on the timeline by specifying [start, end] transcript ranges in the desired new playback sequence (e.g., move a hook to 0s).',
  {
    ranges: z
      .array(
        z.object({
          start: z.number().min(0),
          end: z.number().min(0),
        })
      )
      .describe('Ordered list of timeline { start, end } ranges in the desired new sequence'),
    trackTypes: z
      .array(z.enum(['video', 'audio']))
      .optional()
      .describe('Track types to reorder (defaults to ["video", "audio"])'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('reorder_transcript_ranges', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

// 12. Dedicated GIF, Video & Image Operations
server.tool(
  'list_visual_clips',
  'List all video, image, and GIF clips on the timeline with their transform, crop, speed, volume, and color properties.',
  {
    mediaType: z
      .enum(['video', 'image', 'gif'])
      .optional()
      .describe('Optional filter by "video", "image", or "gif"'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('list_visual_clips', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'transform_visual_clip',
  'Position, scale, rotate, crop, or reset a GIF, image, or video clip on the canvas.',
  {
    clipId: z.string(),
    x: z.number().min(-100).max(100).optional().describe('Horizontal offset % (-100 to 100)'),
    y: z.number().min(-100).max(100).optional().describe('Vertical offset % (-100 to 100)'),
    scale: z.number().min(0.1).max(3).optional().describe('Scale multiplier (0.1 to 3.0)'),
    rotate: z.number().min(-180).max(180).optional().describe('Rotation in degrees (-180 to 180)'),
    cropTop: z.number().min(0).max(45).optional(),
    cropRight: z.number().min(0).max(45).optional(),
    cropBottom: z.number().min(0).max(45).optional(),
    cropLeft: z.number().min(0).max(45).optional(),
    reset: z.boolean().optional().describe('If true, reset all transform & crop values to defaults'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('transform_visual_clip', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'adjust_visual_color',
  'Adjust brightness and contrast on any GIF, image, or video clip.',
  {
    clipId: z.string(),
    brightness: z.number().min(0.2).max(2).optional().describe('Brightness (0.2 to 2.0, 1 = normal)'),
    contrast: z.number().min(0.2).max(2).optional().describe('Contrast (0.2 to 2.0, 1 = normal)'),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('adjust_visual_color', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'set_video_speed_and_audio',
  'Set playback speed (0.5x, 1x, 1.5x, 2x) and audio volume (0 to 2) on a video clip.',
  {
    clipId: z.string(),
    speed: z.union([z.literal(0.5), z.literal(1), z.literal(1.5), z.literal(2)]).optional(),
    volume: z.number().min(0).max(2).optional(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('set_video_speed_and_audio', args);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

server.tool(
  'add_overlay_media',
  'Place a GIF, image, or video from project media (mediaId) or custom assets (fileName) onto a video overlay layer with position, scale, and duration.',
  {
    mediaId: z.string().optional().describe('Existing project mediaId'),
    fileName: z.string().optional().describe('File name from custom assets/gifs or custom assets/media'),
    startTime: z.number().min(0).optional().describe('Start time in seconds (defaults to playhead)'),
    duration: z.number().min(0.2).optional().describe('Overlay duration in seconds'),
    trackIndex: z.number().int().min(1).optional().describe('Overlay video layer index (default 1)'),
    x: z.number().min(-100).max(100).optional(),
    y: z.number().min(-100).max(100).optional(),
    scale: z.number().min(0.1).max(3).optional().describe('Default 0.45 for overlays'),
    rotate: z.number().min(-180).max(180).optional(),
  },
  async (args) => {
    try {
      const result = await sendEditorCommand('add_overlay_media', args, 60000);
      return jsonText(result);
    } catch (err) {
      return errorText(err);
    }
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[D-EDITS MCP] Server running on stdio (bridge: ${BRIDGE_URL})`);
}

main().catch((err) => {
  console.error('[D-EDITS MCP] Fatal error:', err);
  process.exit(1);
});
