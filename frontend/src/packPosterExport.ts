import { api } from './api';
import type { LoadedPack } from './types';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawCheckerboard(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  sq = 12
) {
  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, 14);
  ctx.clip();
  ctx.fillStyle = '#18191E';
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = '#20222A';
  for (let yy = y; yy < y + h; yy += sq) {
    for (let xx = x; xx < x + w; xx += sq) {
      if ((Math.floor((xx - x) / sq) + Math.floor((yy - y) / sq)) % 2 === 1) {
        ctx.fillRect(xx, yy, sq, sq);
      }
    }
  }
  ctx.restore();
}

/**
 * Renders a high-resolution, Peel-branded showcase poster PNG of an entire sticker pack
 * and triggers a clean browser download.
 */
export async function exportPackAsPosterPng(
  pack: LoadedPack,
  onProgress?: (msg: string) => void
): Promise<void> {
  const stickers = pack.stickers;
  if (stickers.length === 0) return;

  // Ensure every sticker has a loaded thumbnail URL (batch fetch any missing ones!)
  const urlMap = new Map<string, string>();
  const missingIds: string[] = [];
  for (const s of stickers) {
    if (s.preview_url) {
      urlMap.set(s.doc_id, s.preview_url);
    } else {
      missingIds.push(s.doc_id);
    }
  }

  if (missingIds.length > 0) {
    onProgress?.(`Fetching ${missingIds.length} thumbnails...`);
    for (let i = 0; i < missingIds.length; i += 30) {
      const chunk = missingIds.slice(i, i + 30);
      try {
        const res = await api.fetchPackThumbs(pack.short_name, chunk);
        if (res?.thumbs) {
          for (const [k, v] of Object.entries(res.thumbs)) {
            urlMap.set(k, v);
          }
        }
      } catch {
        // fallback to direct endpoint
        for (const id of chunk) {
          urlMap.set(id, `/api/media/${id}?pack=${encodeURIComponent(pack.short_name)}`);
        }
      }
    }
  }

  onProgress?.('Rendering poster...');

  // Adaptive grid columns for a balanced, poster-worthy aspect ratio
  const n = stickers.length;
  const cols = n <= 12 ? Math.max(3, Math.min(4, n)) : n <= 25 ? 5 : n <= 42 ? 6 : n <= 64 ? 8 : 10;
  const rows = Math.ceil(n / cols);

  const CELL = 176;
  const FOOTER_H = 26;
  const TILE_H = CELL + FOOTER_H;
  const GAP = 14;
  const PAD_X = 40;
  const HEADER_H = 152;
  const BOTTOM_H = 56;

  const W = PAD_X * 2 + cols * CELL + (cols - 1) * GAP;
  const H = HEADER_H + 28 + rows * TILE_H + (rows - 1) * GAP + 28 + BOTTOM_H;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');

  // 1. Obsidian background + subtle ambient lime radial glow
  ctx.fillStyle = '#0B0B0D';
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(W * 0.25, 0, 20, W * 0.25, 0, W * 0.65);
  glow.addColorStop(0, 'rgba(215, 250, 121, 0.13)');
  glow.addColorStop(1, 'rgba(215, 250, 121, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, 320);

  // Subtle dot-grid texture across canvas
  ctx.fillStyle = 'rgba(255, 255, 255, 0.028)';
  for (let dy = 24; dy < H; dy += 28) {
    for (let dx = 24; dx < W; dx += 28) {
      ctx.fillRect(dx, dy, 2, 2);
    }
  }

  // 2. Header band
  ctx.fillStyle = 'rgba(18, 19, 24, 0.92)';
  ctx.fillRect(0, 0, W, HEADER_H);

  // Acid-lime bottom accent stripe
  ctx.fillStyle = '#D7FA79';
  ctx.fillRect(0, HEADER_H - 4, W, 4);

  // Cover thumbnail badge on left
  const coverSrc = urlMap.get(stickers[0].doc_id) || pack.icon_url || '';
  const coverImg = await loadImage(coverSrc);
  const coverBox = 96;
  const coverX = PAD_X;
  const coverY = (HEADER_H - 4 - coverBox) / 2;

  drawRoundedRect(ctx, coverX, coverY, coverBox, coverBox, 22);
  ctx.fillStyle = '#181A1F';
  ctx.fill();
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = '#D7FA79';
  ctx.stroke();

  if (coverImg) {
    const scale = Math.min((coverBox - 16) / coverImg.width, (coverBox - 16) / coverImg.height);
    const dw = coverImg.width * scale;
    const dh = coverImg.height * scale;
    ctx.drawImage(coverImg, coverX + (coverBox - dw) / 2, coverY + (coverBox - dh) / 2, dw, dh);
  }

  // Title + metadata pills
  const textX = coverX + coverBox + 26;
  ctx.fillStyle = '#F4F4F0';
  ctx.font = '800 40px "Space Grotesk", "Segoe UI", system-ui, sans-serif';
  ctx.textBaseline = 'top';
  ctx.fillText(pack.title, textX, coverY + 6, W - textX - 240);

  // Subtitle pills row: @short_name + count pill
  const pillY = coverY + 58;
  ctx.font = '700 15px "JetBrains Mono", Consolas, monospace';
  const countLabel = `${n} STICKERS`;
  const countW = ctx.measureText(countLabel).width + 24;
  drawRoundedRect(ctx, textX, pillY, countW, 30, 10);
  ctx.fillStyle = '#D7FA79';
  ctx.fill();
  ctx.fillStyle = '#141512';
  ctx.fillText(countLabel, textX + 12, pillY + 7);

  const slugLabel = `@${pack.short_name}`;
  const slugX = textX + countW + 12;
  const slugW = ctx.measureText(slugLabel).width + 24;
  drawRoundedRect(ctx, slugX, pillY, slugW, 30, 10);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.07)';
  ctx.fill();
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.stroke();
  ctx.fillStyle = '#D4D6CE';
  ctx.fillText(slugLabel, slugX + 12, pillY + 7);

  // Top-right peel. brand badge
  const brandW = 112;
  const brandH = 42;
  const brandX = W - PAD_X - brandW;
  const brandY = coverY + 26;
  drawRoundedRect(ctx, brandX, brandY, brandW, brandH, 12);
  ctx.fillStyle = '#D7FA79';
  ctx.fill();
  ctx.fillStyle = '#141512';
  ctx.font = '900 22px "Space Grotesk", "Segoe UI", system-ui, sans-serif';
  ctx.fillText('peel.', brandX + 30, brandY + 9);

  // 3. Load all sticker images concurrently
  const loadedImgs = await Promise.all(
    stickers.map((s) => loadImage(urlMap.get(s.doc_id) || ''))
  );

  // 4. Draw sticker tiles
  const gridTop = HEADER_H + 28;
  for (let i = 0; i < n; i++) {
    const s = stickers[i];
    const img = loadedImgs[i];
    const r = Math.floor(i / cols);
    const c = i % cols;
    const x = PAD_X + c * (CELL + GAP);
    const y = gridTop + r * (TILE_H + GAP);

    // Card frame
    drawRoundedRect(ctx, x, y, CELL, TILE_H, 16);
    ctx.fillStyle = '#14151A';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.stroke();

    // Inner art box with subtle checkerboard
    drawCheckerboard(ctx, x + 6, y + 6, CELL - 12, CELL - 12, 12);

    if (img) {
      const maxDim = CELL - 24;
      const scale = Math.min(maxDim / img.width, maxDim / img.height);
      const dw = img.width * scale;
      const dh = img.height * scale;
      ctx.drawImage(img, x + (CELL - dw) / 2, y + (CELL - dh) / 2, dw, dh);
    }

    // Tile footer strip: #index on left, emoji on right
    ctx.font = '700 12px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = '#8F928A';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${i + 1}`, x + 10, y + CELL + FOOTER_H / 2);

    if (s.emojis.length > 0) {
      ctx.font = '14px "Segoe UI Emoji", "Apple Color Emoji", sans-serif';
      const em = s.emojis[0];
      const emW = ctx.measureText(em).width;
      ctx.fillText(em, x + CELL - emW - 10, y + CELL + FOOTER_H / 2);
    }
  }

  // 5. Clean footer bar
  const footY = H - BOTTOM_H;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  ctx.fillRect(PAD_X, footY, W - PAD_X * 2, 1);

  ctx.textBaseline = 'middle';
  ctx.font = '700 14px "Space Grotesk", "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#9C9E96';
  ctx.fillText('peel. · Stickers. Sorted.', PAD_X, footY + BOTTOM_H / 2);

  const linkText = `t.me/addstickers/${pack.short_name}`;
  ctx.font = '600 13px "JetBrains Mono", Consolas, monospace';
  const linkW = ctx.measureText(linkText).width;
  ctx.fillStyle = '#D7FA79';
  ctx.fillText(linkText, W - PAD_X - linkW, footY + BOTTOM_H / 2);

  // Trigger download
  const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Failed to encode PNG');
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${pack.short_name}_peel_poster.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
