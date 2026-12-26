#!/usr/bin/env python3
"""Post-process generated Peel custom sticker-pack cover icons.

Pipeline per pack:
1. Remove flat chroma background outside the white die-cut sticker border via
   border-connected flood-fill + exact linear foreground unmixing / anti-aliased
   alpha matting along the outer transition ring (zero dark halo, zero interior
   holes eaten).
2. Remove stray micro-specks outside the main sticker silhouette.
3. Tightly center-crop to a square canvas with uniform ~6% padding.
4. Export:
   - pack_icons/full/<pack_name>.png             (512x512 RGBA PNG)
   - pack_icons/telegram_100x100/<pack_name>.png (100x100 RGBA PNG, <= 128 KB)
5. Build pack_icons/preview_sheet.png:
   - Tier 1: 5x2 grid at 200x200 on Light Telegram/checker backdrop
   - Tier 2: 5x2 grid at 200x200 on Dark Telegram backdrop
   - Tier 3: Actual-size 44x44 Telegram sticker-tray strip (Light + Dark)
"""

from __future__ import annotations

import argparse
import io
import json
import math
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT_DIR = REPO_ROOT / "pack_icons"

TELEGRAM_SIZE = 100
TELEGRAM_MAX_BYTES = 128 * 1024
FULL_SIZE = 512
PADDING_RATIO = 0.06


@dataclass(frozen=True)
class PackSpec:
    name: str
    accent_hex: str
    short_label: str


PACK_SPECS: tuple[PackSpec, ...] = (
    PackSpec("Mohaned_cropped", "#B6FF3B", "cropped"),
    PackSpec("Mohaned_gaming", "#22D3EE", "gaming"),
    PackSpec("Mohaned_weeb", "#A855F7", "weeb"),
    PackSpec("Mohaned_arabi", "#F59E0B", "arabi"),
    PackSpec("Mohaned_pookie", "#FB7185", "pookie"),
    PackSpec("Mohaned_critters", "#FB923C", "critters"),
    PackSpec("Mohaned_toons", "#EF4444", "toons"),
    PackSpec("Mohaned_speechless", "#64748B", "speechless"),
    PackSpec("Mohaned_cooked", "#F97316", "cooked"),
    PackSpec("Mohaned_yapping", "#FACC15", "yapping"),
)


def hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    h = hex_color.lstrip("#")
    return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))


def estimate_corner_bg(rgb: np.ndarray, patch: int = 24) -> np.ndarray:
    """Estimate flat background RGB from the four image corners."""
    h, w, _ = rgb.shape
    p = min(patch, h // 10, w // 10)
    corners = np.concatenate(
        [
            rgb[:p, :p].reshape(-1, 3),
            rgb[:p, w - p :].reshape(-1, 3),
            rgb[h - p :, :p].reshape(-1, 3),
            rgb[h - p :, w - p :].reshape(-1, 3),
        ],
        axis=0,
    )
    return np.median(corners, axis=0).astype(np.float32)


def remove_flat_background(
    img: Image.Image,
    bg_threshold: float = 42.0,
    cut_interior_white_ring_bg: bool = True,
) -> Image.Image:
    """Remove flat dark background outside white die-cut border with clean AA matting."""
    rgb_u8 = np.asarray(img.convert("RGB"), dtype=np.uint8)
    rgb = rgb_u8.astype(np.float32)
    h, w, _ = rgb.shape

    bg_rgb = estimate_corner_bg(rgb)
    dist_bg = np.linalg.norm(rgb - bg_rgb[None, None, :], axis=2)

    # 1. Border-connected definite background mask via 4-connected flood-fill
    bg_candidates = (dist_bg < bg_threshold).astype(np.uint8)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(bg_candidates, connectivity=4)

    border_labels: set[int] = set()
    border_labels.update(np.unique(labels[0, :]).tolist())
    border_labels.update(np.unique(labels[h - 1, :]).tolist())
    border_labels.update(np.unique(labels[:, 0]).tolist())
    border_labels.update(np.unique(labels[:, w - 1]).tolist())
    border_labels.discard(0)

    exterior_bg = np.isin(labels, list(border_labels))

    # Optional: detect interior background cutouts ONLY if strictly ringed by pure white border
    if cut_interior_white_ring_bg and num_labels > 1:
        k5 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
        for lbl in range(1, num_labels):
            if lbl in border_labels:
                continue
            area = int(stats[lbl, cv2.CC_STAT_AREA])
            if area < 120:
                continue
            comp_mask = (labels == lbl).astype(np.uint8)
            ring = (cv2.dilate(comp_mask, k5) - comp_mask) > 0
            if not np.any(ring):
                continue
            ring_pixels = rgb[ring]
            ring_luma = ring_pixels.mean(axis=1)
            ring_chroma = ring_pixels.max(axis=1) - ring_pixels.min(axis=1)
            # Only treat as background hole if >90% of surrounding ring is clean white border
            white_ratio = float(np.mean((ring_luma > 215.0) & (ring_chroma < 28.0)))
            if white_ratio > 0.90:
                exterior_bg |= comp_mask > 0

    # 2. Identify narrow outer transition band (between definite bg and opaque white border)
    #    Project edge pixels onto line from bg_rgb -> pure white (255, 255, 255) for exact AA alpha.
    white_rgb = np.array([255.0, 255.0, 255.0], dtype=np.float32)
    vec_bw = white_rgb - bg_rgb
    denom = float(np.dot(vec_bw, vec_bw))
    proj_alpha = np.clip(
        np.sum((rgb - bg_rgb[None, None, :]) * vec_bw[None, None, :], axis=2) / max(denom, 1.0),
        0.0,
        1.0,
    )

    k_band = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13))
    bg_dilated = cv2.dilate(exterior_bg.astype(np.uint8), k_band) > 0
    transition_band = bg_dilated & (~exterior_bg)

    alpha = np.ones((h, w), dtype=np.float32)
    alpha[exterior_bg] = 0.0

    # Within the outer transition ring, compute smooth anti-aliased alpha for pixels blending bg->white
    # Guard against accidentally touching dark outlines if a sticker lacked a white border somewhere:
    # check perpendicular distance from the bg->white line AND ensure pixel is actually adjacent to bg
    # or already on the white-border side (avoid eating black ink lines inside the sticker).
    reconstructed = bg_rgb[None, None, :] + proj_alpha[:, :, None] * vec_bw[None, None, :]
    perp_err = np.linalg.norm(rgb - reconstructed, axis=2)
    # Require bg-to-white ramp pixels to stay strictly connected to exterior_bg (never jump across pure white onto black ink!)
    bw_ramp_cand = (transition_band & (perp_err < 55.0) & (proj_alpha < 0.96)).astype(np.uint8)
    seed_and_ramp = (exterior_bg.astype(np.uint8) | bw_ramp_cand)
    sr_n, sr_labels = cv2.connectedComponents(seed_and_ramp, connectivity=8)
    ext_labels = np.unique(sr_labels[exterior_bg])
    on_bw_ramp = (bw_ramp_cand > 0) & np.isin(sr_labels, ext_labels)

    # Remap [0.06, 0.94] -> [0.0, 1.0] to snap JPEG ringing cleanly while preserving silky AA
    ramp_alpha = np.clip((proj_alpha - 0.06) / (0.94 - 0.06), 0.0, 1.0)
    alpha[on_bw_ramp] = ramp_alpha[on_bw_ramp]

    # Gentle 1-pixel edge cleanup: kill tiny opaque stray islands detached from main sticker
    fg_bin = (alpha > 0.15).astype(np.uint8)
    fg_n, fg_labels, fg_stats, _ = cv2.connectedComponentsWithStats(fg_bin, connectivity=8)
    if fg_n > 2:
        areas = fg_stats[1:, cv2.CC_STAT_AREA]
        largest_lbl = int(np.argmax(areas)) + 1
        largest_area = int(areas[largest_lbl - 1])
        # Keep main sticker + any intentional secondary piece (e.g. nearby sparkle >= 0.3% of main area)
        keep_mask = np.zeros_like(fg_bin, dtype=bool)
        for lbl in range(1, fg_n):
            if lbl == largest_lbl or int(fg_stats[lbl, cv2.CC_STAT_AREA]) >= max(120, int(largest_area * 0.003)):
                keep_mask |= fg_labels == lbl
        alpha[~keep_mask] = 0.0

    # 3. Color decontamination along outer anti-aliased white border + transparent pixels
    #    Setting transparent & semi-transparent outer border pixels toward pure white removes
    #    ANY dark navy halo on Light Mode backgrounds and during Lanczos downscaling.
    out_rgb = rgb.copy()
    semi_edge = on_bw_ramp & (alpha > 0.0) & (alpha < 1.0)
    out_rgb[semi_edge] = 255.0
    out_rgb[alpha <= 0.0] = 255.0

    # Also clean any slight dark-navy bleed on the outermost 1px of full-alpha white pixels
    opaque_mask = (alpha >= 0.99).astype(np.uint8)
    outer_opaque_ring = (opaque_mask - cv2.erode(opaque_mask, np.ones((3, 3), np.uint8))) > 0
    near_white_ring = outer_opaque_ring & (perp_err < 45.0) & (proj_alpha > 0.72)
    out_rgb[near_white_ring] = np.clip(
        out_rgb[near_white_ring] * 0.35 + 255.0 * 0.65, 0.0, 255.0
    )

    rgba = np.dstack(
        [
            np.clip(np.round(out_rgb), 0, 255).astype(np.uint8),
            np.clip(np.round(alpha * 255.0), 0, 255).astype(np.uint8),
        ]
    )
    return Image.fromarray(rgba, mode="RGBA")


def crop_and_square_pad(rgba_img: Image.Image, padding_ratio: float = PADDING_RATIO) -> Image.Image:
    """Tightly crop to non-transparent bounds and center on a square canvas with clean padding."""
    arr = np.asarray(rgba_img)
    alpha = arr[:, :, 3]
    ys, xs = np.where(alpha >= 12)
    if len(xs) == 0 or len(ys) == 0:
        raise ValueError("Empty alpha mask after background removal")

    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    cropped = rgba_img.crop((x0, y0, x1, y1))

    cw, ch = cropped.size
    side = int(math.ceil(max(cw, ch) / max(1.0 - 2.0 * padding_ratio, 0.5)))
    canvas = Image.new("RGBA", (side, side), (255, 255, 255, 0))
    ox = (side - cw) // 2
    oy = (side - ch) // 2
    canvas.paste(cropped, (ox, oy), cropped)
    return canvas


def encode_telegram_png(square_rgba: Image.Image) -> bytes:
    """Downscale cleanly to exact 100x100 RGBA PNG <= 128 KB."""
    resized = square_rgba.resize((TELEGRAM_SIZE, TELEGRAM_SIZE), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    resized.save(buf, format="PNG", optimize=True)
    data = buf.getvalue()
    if len(data) <= TELEGRAM_MAX_BYTES:
        return data

    # Fallback quantization while keeping alpha if somehow > 128 KB
    quant = resized.quantize(colors=256, method=Image.Quantize.FASTOCTREE).convert("RGBA")
    buf2 = io.BytesIO()
    quant.save(buf2, format="PNG", optimize=True)
    data2 = buf2.getvalue()
    if len(data2) > TELEGRAM_MAX_BYTES:
        raise RuntimeError(f"Telegram PNG exceeded 128 KB even after quantization: {len(data2)} bytes")
    return data2


def load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        [
            "C:/Windows/Fonts/segoeuib.ttf",
            "C:/Windows/Fonts/arialbd.ttf",
            "C:/Windows/Fonts/calibrib.ttf",
        ]
        if bold
        else [
            "C:/Windows/Fonts/segoeui.ttf",
            "C:/Windows/Fonts/arial.ttf",
            "C:/Windows/Fonts/calibri.ttf",
        ]
    )
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def draw_checkerboard(w: int, h: int, c1: tuple[int, int, int], c2: tuple[int, int, int], tile: int = 12) -> Image.Image:
    ys = np.arange(h)[:, None] // tile
    xs = np.arange(w)[None, :] // tile
    mask = ((xs + ys) % 2) == 0
    arr = np.empty((h, w, 3), dtype=np.uint8)
    arr[mask] = c1
    arr[~mask] = c2
    return Image.fromarray(arr, mode="RGB")


def build_preview_sheet(
    full_icons: dict[str, Image.Image],
    tg_icons: dict[str, tuple[Image.Image, int]],
    out_path: Path,
) -> None:
    """Create a 2-tier (Light + Dark 200x200 grids) + 44x44 Telegram tray preview contact sheet."""
    cols = 5
    rows = 2
    tile_icon = 200
    card_w = 228
    card_h = 258
    gap = 18
    outer_pad = 36
    section_header_h = 46

    sheet_w = outer_pad * 2 + cols * card_w + (cols - 1) * gap
    grid_h = rows * card_h + (rows - 1) * gap

    top_banner_h = 84
    tier1_y = top_banner_h + 18
    tier2_y = tier1_y + section_header_h + grid_h + 34
    tier3_y = tier2_y + section_header_h + grid_h + 34
    tier3_h = section_header_h + 178
    sheet_h = tier3_y + tier3_h + outer_pad

    sheet = Image.new("RGB", (sheet_w, sheet_h), (15, 17, 23))
    draw = ImageDraw.Draw(sheet)

    font_title = load_font(30, bold=True)
    font_sub = load_font(16, bold=False)
    font_sec = load_font(20, bold=True)
    font_label = load_font(15, bold=True)
    font_meta = load_font(13, bold=False)

    # Top title banner
    draw.rectangle([0, 0, sheet_w, top_banner_h], fill=(20, 22, 29))
    draw.rectangle([0, top_banner_h - 3, sheet_w, top_banner_h], fill=(215, 250, 121))
    draw.text((outer_pad, 16), "peel.  Custom Pack Cover Icons (10 Sets)", fill=(215, 250, 121), font=font_title)
    draw.text(
        (outer_pad, 54),
        "Sticker-Buddy Mascot Series  |  512x512 Transparent PNG + 100x100 Telegram Cover Spec (<=128 KB)",
        fill=(180, 188, 200),
        font=font_sub,
    )

    def render_grid_tier(y_start: int, title: str, dark_mode: bool) -> None:
        draw.text((outer_pad, y_start + 8), title, fill=(235, 240, 248), font=font_sec)
        grid_top = y_start + section_header_h

        for idx, spec in enumerate(PACK_SPECS):
            r, c = divmod(idx, cols)
            x = outer_pad + c * (card_w + gap)
            y = grid_top + r * (card_h + gap)

            card_bg = (23, 33, 43) if dark_mode else (246, 248, 251)
            border_col = (45, 60, 76) if dark_mode else (210, 218, 228)
            label_col = (240, 245, 250) if dark_mode else (24, 30, 38)
            meta_col = (148, 163, 184) if dark_mode else (92, 104, 120)

            draw.rounded_rectangle([x, y, x + card_w, y + card_h], radius=16, fill=card_bg, outline=border_col, width=2)

            # Subtle checker backing right behind the 200x200 icon slot to reveal transparency & edge cleanliness
            checker = draw_checkerboard(
                tile_icon,
                tile_icon,
                (28, 39, 51) if dark_mode else (255, 255, 255),
                (22, 31, 41) if dark_mode else (238, 242, 247),
                tile=10,
            )
            ix = x + (card_w - tile_icon) // 2
            iy = y + 12
            sheet.paste(checker, (ix, iy))

            icon_200 = full_icons[spec.name].resize((tile_icon, tile_icon), Image.Resampling.LANCZOS)
            sheet.paste(icon_200, (ix, iy), icon_200)

            # Pop-color dot + pack name + Telegram file size
            dot_x = x + 14
            dot_y = y + tile_icon + 21
            draw.ellipse([dot_x, dot_y, dot_x + 11, dot_y + 11], fill=hex_to_rgb(spec.accent_hex))
            draw.text((dot_x + 17, y + tile_icon + 16), spec.name, fill=label_col, font=font_label)

            _, kb_bytes = tg_icons[spec.name]
            kb_str = f"100x100: {kb_bytes / 1024:.1f} KB  |  {spec.accent_hex}"
            draw.text((x + 14, y + tile_icon + 37), kb_str, fill=meta_col, font=font_meta)

    render_grid_tier(tier1_y, "TIER 1 — Light Mode / Checker Backdrop (200x200 preview — checks for dark halo / edge bleed)", dark_mode=False)
    render_grid_tier(tier2_y, "TIER 2 — Telegram Dark Mode Backdrop (#17212B, 200x200 preview — verifies white die-cut pop)", dark_mode=True)

    # Tier 3 — Actual-size 44x44 Telegram sticker tray strip simulation (Light + Dark)
    draw.text(
        (outer_pad, tier3_y + 8),
        "TIER 3 — Actual-Size 44x44 Telegram Sticker-Tray Strip Simulation (rendered directly from 100x100 Telegram PNGs)",
        fill=(235, 240, 248),
        font=font_sec,
    )

    strip_top = tier3_y + section_header_h
    strip_h = 72
    slot_size = 44
    slot_gap = 18

    for row_idx, (mode_name, bar_bg, bar_outline, pill_bg, text_col) in enumerate(
        [
            ("Telegram Light Tray", (255, 255, 255), (218, 224, 232), (235, 242, 252), (48, 58, 70)),
            ("Telegram Dark Tray", (23, 33, 43), (45, 60, 76), (36, 52, 69), (210, 222, 236)),
        ]
    ):
        sy = strip_top + row_idx * (strip_h + 18)
        draw.rounded_rectangle(
            [outer_pad, sy, sheet_w - outer_pad, sy + strip_h],
            radius=18,
            fill=bar_bg,
            outline=bar_outline,
            width=2,
        )
        draw.text((outer_pad + 20, sy + 26), mode_name, fill=text_col, font=font_label)

        icons_start_x = outer_pad + 210
        for idx, spec in enumerate(PACK_SPECS):
            sx = icons_start_x + idx * (slot_size + slot_gap)
            icon_y = sy + (strip_h - slot_size) // 2
            if idx == 0:
                # Highlight active pack slot like Telegram's tray selection pill
                draw.rounded_rectangle(
                    [sx - 6, icon_y - 6, sx + slot_size + 6, icon_y + slot_size + 6],
                    radius=12,
                    fill=pill_bg,
                )
            tg_img, _ = tg_icons[spec.name]
            tray_44 = tg_img.resize((slot_size, slot_size), Image.Resampling.LANCZOS)
            sheet.paste(tray_44, (sx, icon_y), tray_44)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(out_path, format="PNG", optimize=True)


def resolve_input_file(input_dir: Path, pack_name: str) -> Path:
    """Locate source image for a given pack name (exact or prefix match)."""
    for ext in (".png", ".jpg", ".jpeg", ".webp"):
        exact = input_dir / f"{pack_name}{ext}"
        if exact.exists():
            return exact
        lower = input_dir / f"{pack_name.lower()}{ext}"
        if lower.exists():
            return lower

    prefix = pack_name.lower()
    matches = sorted(
        p
        for p in input_dir.iterdir()
        if p.is_file()
        and p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"}
        and p.stem.lower().startswith(prefix)
    )
    if matches:
        return matches[-1]
    raise FileNotFoundError(f"No source image found for {pack_name} in {input_dir}")


def main() -> None:
    parser = argparse.ArgumentParser(description="Build Peel custom pack cover icons and preview sheet.")
    parser.add_argument(
        "--input-dir",
        type=Path,
        required=True,
        help="Directory containing the 10 raw generated pack icon images.",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=DEFAULT_OUT_DIR,
        help="Output root directory (default: <repo>/pack_icons).",
    )
    parser.add_argument(
        "--bg-threshold",
        type=float,
        default=42.0,
        help="RGB Euclidean distance threshold for corner flood-fill background detection.",
    )
    parser.add_argument(
        "--padding",
        type=float,
        default=PADDING_RATIO,
        help="Square crop padding ratio per side (default: 0.06).",
    )
    parser.add_argument(
        "--no-cut-interior-bg",
        action="store_true",
        help="Disable interior white-ringed background cutout detection.",
    )
    args = parser.parse_args()

    full_dir = args.output_dir / "full"
    tg_dir = args.output_dir / "telegram_100x100"
    full_dir.mkdir(parents=True, exist_ok=True)
    tg_dir.mkdir(parents=True, exist_ok=True)

    full_icons: dict[str, Image.Image] = {}
    tg_icons: dict[str, tuple[Image.Image, int]] = {}
    manifest: list[dict[str, object]] = []

    for spec in PACK_SPECS:
        src_path = resolve_input_file(args.input_dir, spec.name)
        with Image.open(src_path) as raw:
            cutout = remove_flat_background(
                raw,
                bg_threshold=args.bg_threshold,
                cut_interior_white_ring_bg=not args.no_cut_interior_bg,
            )

        squared = crop_and_square_pad(cutout, padding_ratio=args.padding)

        full_img = squared.resize((FULL_SIZE, FULL_SIZE), Image.Resampling.LANCZOS)
        full_path = full_dir / f"{spec.name}.png"
        full_img.save(full_path, format="PNG", optimize=True)

        tg_bytes = encode_telegram_png(squared)
        tg_path = tg_dir / f"{spec.name}.png"
        tg_path.write_bytes(tg_bytes)

        with Image.open(tg_path) as verified_tg:
            assert verified_tg.size == (TELEGRAM_SIZE, TELEGRAM_SIZE), f"{tg_path} size mismatch: {verified_tg.size}"
            assert verified_tg.mode == "RGBA", f"{tg_path} mode mismatch: {verified_tg.mode}"
            tg_loaded = verified_tg.copy()

        assert len(tg_bytes) <= TELEGRAM_MAX_BYTES, f"{tg_path} exceeds 128 KB ({len(tg_bytes)} bytes)"

        full_icons[spec.name] = full_img
        tg_icons[spec.name] = (tg_loaded, len(tg_bytes))

        entry = {
            "pack": spec.name,
            "accent_hex": spec.accent_hex,
            "full_path": str(full_path),
            "full_size": list(full_img.size),
            "full_kb": round(full_path.stat().st_size / 1024.0, 2),
            "telegram_path": str(tg_path),
            "telegram_size": [TELEGRAM_SIZE, TELEGRAM_SIZE],
            "telegram_mode": "RGBA",
            "telegram_kb": round(len(tg_bytes) / 1024.0, 2),
        }
        manifest.append(entry)
        print(
            f"[OK] {spec.name:20s} | full: 512x512 ({entry['full_kb']:6.1f} KB) | "
            f"telegram: 100x100 RGBA ({entry['telegram_kb']:5.1f} KB)"
        )

    preview_path = args.output_dir / "preview_sheet.png"
    build_preview_sheet(full_icons, tg_icons, preview_path)
    print(f"\n[OK] Preview contact sheet written to: {preview_path} ({preview_path.stat().st_size / 1024:.1f} KB)")

    manifest_path = args.output_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"[OK] Manifest written to:              {manifest_path}")


if __name__ == "__main__":
    main()
