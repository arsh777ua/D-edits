import fs from 'node:fs';
import path from 'node:path';

export const CUSTOM_ASSETS_ROOT = path.resolve(process.cwd(), 'custom assets');

const CATEGORY_CONFIG = {
  sfx: {
    exts: new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac']),
  },
  music: {
    exts: new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac']),
  },
  gifs: {
    exts: new Set(['.gif']),
  },
  media: {
    exts: new Set([
      '.mp4', '.mov', '.webm', '.m4v',
      '.png', '.jpg', '.jpeg', '.webp', '.gif',
      '.bmp', '.svg', '.avif', '.ico', '.tif', '.tiff', '.jfif', '.heic', '.heif', '.apng',
    ]),
  },
};

const MIME_MAP = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.m4v': 'video/x-m4v',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.jfif': 'image/jpeg',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
  '.apng': 'image/apng',
};

const VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.m4v']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac']);

function ensureCategoryDirs() {
  for (const cat of Object.keys(CATEGORY_CONFIG)) {
    const dir = path.join(CUSTOM_ASSETS_ROOT, cat);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

function getMediaTypeForExt(ext) {
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  return 'image';
}

function detectCategoryForExt(ext, fallbackCategory = 'media') {
  if (ext === '.gif') return 'gifs';
  if (VIDEO_EXTS.has(ext)) return 'media';
  if (AUDIO_EXTS.has(ext)) {
    return fallbackCategory === 'sfx' ? 'sfx' : 'music';
  }
  if (CATEGORY_CONFIG.media.exts.has(ext)) return 'media';
  return null;
}

function listCategoryFiles(category) {
  const cfg = CATEGORY_CONFIG[category];
  if (!cfg) return [];
  const dir = path.join(CUSTOM_ASSETS_ROOT, category);
  if (!fs.existsSync(dir)) return [];

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isFile() && cfg.exts.has(path.extname(e.name).toLowerCase()))
    .map((e) => {
      const ext = path.extname(e.name).toLowerCase();
      const fullPath = path.join(dir, e.name);
      let size = 0;
      try {
        size = fs.statSync(fullPath).size;
      } catch {
        // ignore
      }
      return {
        id: `${category}:${e.name}`,
        category,
        fileName: e.name,
        name: e.name.replace(/\.[^.]+$/, ''),
        ext,
        size,
        mimeType: MIME_MAP[ext] || 'application/octet-stream',
        mediaType: getMediaTypeForExt(ext),
        url: `/custom-assets/${category}/${encodeURIComponent(e.name)}`,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function listAllCustomAssets() {
  ensureCategoryDirs();
  return {
    sfx: listCategoryFiles('sfx'),
    media: listCategoryFiles('media'),
    gifs: listCategoryFiles('gifs'),
    music: listCategoryFiles('music'),
  };
}

export function attachCustomAssetsMiddleware(middlewares) {
  ensureCategoryDirs();

  // List all custom assets across sfx, media, gifs, music
  middlewares.use('/api/custom-assets/events', (req, res) => {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.write('event: connected\ndata: {}\n\n');

    let debounceTimer = null;
    let watcher = null;
    const notify = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        try {
          res.write(`event: update\ndata: ${Date.now()}\n\n`);
        } catch {
          // client disconnected
        }
      }, 250);
    };

    try {
      watcher = fs.watch(CUSTOM_ASSETS_ROOT, { recursive: true }, notify);
    } catch {
      // recursive watch fallback: watch each category directory individually
      const subWatchers = Object.keys(CATEGORY_CONFIG).map((cat) => {
        try {
          return fs.watch(path.join(CUSTOM_ASSETS_ROOT, cat), notify);
        } catch {
          return null;
        }
      });
      watcher = {
        close: () => {
          for (const w of subWatchers) w?.close();
        },
      };
    }

    req.on?.('close', () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      watcher?.close();
    });
  });

  // Upload / drop a custom asset directly into custom assets/<category>
  middlewares.use('/api/custom-assets/upload', (req, res) => {
    if (req.method !== 'POST') {
      res.statusCode = 405;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'Method not allowed' }));
      return;
    }

    try {
      const urlObj = new URL(req.url || '', 'http://localhost');
      const requestedCategory = urlObj.searchParams.get('category') || 'auto';
      const rawFileName =
        urlObj.searchParams.get('fileName') ||
        req.headers?.['x-file-name'] ||
        '';
      const safeName = path.basename(decodeURIComponent(String(rawFileName))).replace(
        /[<>:"/\\|?*]/g,
        '_'
      );

      if (!safeName) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: 'Missing fileName' }));
        return;
      }

      const ext = path.extname(safeName).toLowerCase();
      let targetCategory =
        requestedCategory in CATEGORY_CONFIG ? requestedCategory : null;

      if (!targetCategory || !CATEGORY_CONFIG[targetCategory].exts.has(ext)) {
        targetCategory = detectCategoryForExt(ext, requestedCategory);
      }

      if (!targetCategory) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: `Unsupported file extension: ${ext}` }));
        return;
      }

      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => {
        try {
          ensureCategoryDirs();
          const buf = Buffer.concat(chunks);
          const destPath = path.join(CUSTOM_ASSETS_ROOT, targetCategory, safeName);
          fs.writeFileSync(destPath, buf);
          const item = listCategoryFiles(targetCategory).find(
            (f) => f.fileName === safeName
          );
          res.statusCode = 200;
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify({ ok: true, category: targetCategory, asset: item }));
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Failed to save asset',
            })
          );
        }
      });
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : 'Upload failed',
        })
      );
    }
  });

  // List all custom assets
  middlewares.use('/api/custom-assets', (_req, res) => {
    try {
      const categories = listAllCustomAssets();
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ categories }));
    } catch {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          categories: { sfx: [], media: [], gifs: [], music: [] },
        })
      );
    }
  });

  // Serve files from /custom-assets/<category>/<fileName> with Range support
  middlewares.use('/custom-assets/', (req, res, next) => {
    try {
      const cleanUrl = (req.url || '').split('?')[0].replace(/^\/+/, '');
      const parts = cleanUrl.split('/');
      if (parts.length < 2) {
        next();
        return;
      }
      const category = parts[0];
      if (!(category in CATEGORY_CONFIG)) {
        next();
        return;
      }
      const safeName = path.basename(decodeURIComponent(parts.slice(1).join('/')));
      const fullPath = path.join(CUSTOM_ASSETS_ROOT, category, safeName);
      if (!safeName || !fs.existsSync(fullPath)) {
        next();
        return;
      }

      const ext = path.extname(safeName).toLowerCase();
      const mime = MIME_MAP[ext] || 'application/octet-stream';
      const stat = fs.statSync(fullPath);
      const total = stat.size;
      const rangeHeader = req.headers?.range;

      if (rangeHeader) {
        const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = Number(match[1]);
          const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
          if (start <= end && start < total) {
            res.statusCode = 206;
            res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Content-Length', String(end - start + 1));
            res.setHeader('Content-Type', mime);
            fs.createReadStream(fullPath, { start, end }).pipe(res);
            return;
          }
        }
      }

      res.statusCode = 200;
      res.setHeader('Content-Type', mime);
      res.setHeader('Content-Length', String(total));
      res.setHeader('Accept-Ranges', 'bytes');
      fs.createReadStream(fullPath).pipe(res);
    } catch {
      next();
    }
  });
}
