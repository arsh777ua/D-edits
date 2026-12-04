import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { evaluateCaptionAnimation } from './dist/utils/captions.js';
import { renderGraphicToCanvas } from './dist/utils/graphicsRenderer.js';

let fontsLoaded = false;
export function ensureSystemFontsLoaded() {
  if (fontsLoaded) return;
  fontsLoaded = true;
  try {
    GlobalFonts.loadSystemFonts();
  } catch {
    // Ignore if unavailable
  }
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function hexToRgba(hex, alpha = 1) {
  const clean = (hex || '#000000').replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, '0');
  const r = parseInt(full.slice(0, 2) || '00', 16);
  const g = parseInt(full.slice(2, 4) || '00', 16);
  const b = parseInt(full.slice(4, 6) || '00', 16);
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1)})`;
}

function cleanFontName(fontFamily) {
  return (fontFamily || 'Segoe UI').split(',')[0].replace(/['"]/g, '').trim() || 'Segoe UI';
}

function renderTextClip(ctx, width, height, time, tClip) {
  if (!tClip.text) return;
  const anim = evaluateCaptionAnimation(tClip, time);
  ctx.save();
  const resScale = height / 720;
  const scaledFontSize = tClip.fontSize * resScale;
  const weight = tClip.bold === false ? 400 : 700;
  const family = cleanFontName(tClip.fontFamily);
  ctx.font = `${weight} ${scaledFontSize}px "${family}"`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = anim.opacity;

  const tx = width / 2 + (tClip.x / 100) * width;
  const ty =
    height / 2 + (tClip.y / 100) * height + anim.translateY * resScale;

  ctx.translate(tx, ty);
  ctx.scale(anim.scale, anim.scale);

  const lines = tClip.text.split('\n');
  const lineHeight = scaledFontSize * 1.25;
  const maxLineW = Math.max(
    ...lines.map((l) => ctx.measureText(l).width),
    scaledFontSize
  );
  const totalH = lines.length * lineHeight;

  const bgAlpha = tClip.bgOpacity ?? (anim.hasBackground ? 0.78 : 0);
  if (bgAlpha > 0) {
    const padX = 16 * resScale;
    const padY = 8 * resScale;
    const boxW = maxLineW + padX * 2;
    const boxH = totalH + padY * 2;
    const rad = 10 * resScale;

    ctx.save();
    ctx.fillStyle = hexToRgba(tClip.bgColor ?? '#000000', bgAlpha);
    ctx.beginPath();
    ctx.roundRect(-boxW / 2, -boxH / 2, boxW, boxH, rad);
    ctx.fill();
    ctx.restore();
  }

  const shadowBlur = (tClip.shadowBlur ?? 6) * resScale;
  if (anim.isNeon) {
    ctx.shadowColor = tClip.color;
    ctx.shadowBlur = 18 * resScale;
  } else if (shadowBlur > 0) {
    ctx.shadowColor = tClip.shadowColor ?? 'rgba(0, 0, 0, 0.85)';
    ctx.shadowBlur = shadowBlur;
    ctx.shadowOffsetY = 2 * resScale;
  }

  const outlineW = (tClip.outlineWidth ?? 0) * resScale;
  if (outlineW > 0) {
    ctx.lineWidth = outlineW * 2;
    ctx.strokeStyle = tClip.outlineColor ?? '#000000';
    ctx.lineJoin = 'round';
  }

  const startY = -((lines.length - 1) * lineHeight) / 2;

  if (anim.isHighlightTemplate) {
    const tokens = tClip.text.trim().split(/\s+/).filter(Boolean);
    const spaceW = ctx.measureText(' ').width;
    const widths = tokens.map((tok) => ctx.measureText(tok).width);
    const totalLineW =
      widths.reduce((a, b) => a + b, 0) +
      Math.max(0, tokens.length - 1) * spaceW;
    let cursorX = -totalLineW / 2;
    const highlightCol = tClip.highlightColor ?? '#fde047';

    tokens.forEach((tok, idx) => {
      const w = widths[idx];
      const isActive = idx === anim.activeWordIndex;
      const isFuture = anim.isSequentialReveal && idx > anim.activeWordIndex;
      ctx.save();
      ctx.globalAlpha = anim.opacity * (isFuture ? 0.18 : 1);
      ctx.fillStyle = isActive ? highlightCol : tClip.color;
      const cx = cursorX + w / 2;
      if (outlineW > 0) ctx.strokeText(tok, cx, 0);
      ctx.fillText(tok, cx, 0);
      ctx.restore();
      cursorX += w + spaceW;
    });
  } else {
    ctx.fillStyle = tClip.color;
    lines.forEach((line, idx) => {
      const ly = startY + idx * lineHeight;
      if (outlineW > 0) ctx.strokeText(line, 0, ly);
      ctx.fillText(line, 0, ly);
    });
  }
  ctx.restore();
}

export function createOverlayRenderer(width, height, clips) {
  ensureSystemFontsLoaded();
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  const gClips = (clips || [])
    .filter((c) => c.trackType === 'graphics')
    .sort((a, b) => (a.trackIndex ?? 0) - (b.trackIndex ?? 0));
  const tClips = (clips || [])
    .filter((c) => c.trackType === 'text' || c.trackType === 'captions')
    .sort((a, b) => (a.trackIndex ?? 0) - (b.trackIndex ?? 0));

  return {
    hasAny: gClips.length > 0 || tClips.length > 0,
    renderFrameRgba(time) {
      ctx.clearRect(0, 0, width, height);
      for (const g of gClips) {
        if (time >= g.startTime - 0.0005 && time < g.startTime + g.duration - 0.0005) {
          renderGraphicToCanvas({
            ctx,
            width,
            height,
            time,
            clip: g,
            backdropCanvas: canvas,
          });
        }
      }
      for (const t of tClips) {
        if (time >= t.startTime - 0.0005 && time < t.startTime + t.duration - 0.0005) {
          renderTextClip(ctx, width, height, time, t);
        }
      }
      return canvas.data();
    },
  };
}
