# peel. — Stickers. Sorted.

![peel.](frontend/public/peel-logo.svg)

A tactile, visual web studio for organizing, deduplicating, analyzing, and auto-sorting Telegram sticker packs — built with FastAPI + Telethon + RapidOCR + scikit-learn + React + Tailwind CSS + `@dnd-kit`.

## Features

- **All Stickers Library & Ripped-Paper Sticker Board**:
  - **Library (`ALL STICKERS`)**: Browse, search (`Ctrl+K`), filter (`Transparent`, `White BG`, `Has Text`, `No Text`), multi-select, and inspect every sticker across all your loaded packs.
  - **Board (`STICKER BOARD`)**: Side-by-side multi-pack columns with die-cut pack icons, alternating cream/lime headers, and smooth cross-pack drag-and-drop.
  - **Floating Bottom Selection Dock**: 1-click **Swap** (even across full 120/120 packs), **Move to Pack**, **Edit Emoji**, and **Delete**, with full Undo/Redo (`Ctrl+Z` / `Ctrl+Y`).
- **Flexible Telegram Auth**:
  - **Telegram Login**: `API ID`, `API Hash`, phone → OTP → optional 2FA password right in the browser.
  - **Local Session**: Connect directly to an existing local `api.json` + `.session` file in-place (never copied or committed).
  - **Session String**: Instant reconnect with a Telethon `StringSession`.
- **Visual Analysis, Local OCR & Smart Auto-Sort**:
  - Perceptual hashing (`dHash` + `pHash`) + multi-scale visual embeddings for cross-pack duplicate & near-duplicate detection.
  - Automatic background tagging (`TR`, `WH`, `DK`, `CL`) and local CPU OCR (`RapidOCR`) for `Has Text` / `No Text` filtering and meme-text search.
  - 6 Auto-Sort modes: Visual Similarity Chain, Meme Clusters, Background Style, Color Spectrum, Text vs. No-Text, and **Rule-Based Pack Organizer**.
- **Safe Sync to Telegram Engine**:
  - Dry-run diff preview, automatic pre-apply backup (`backend/.backups/`), copy-then-remove transfers preserving emojis & keywords, `StickersTooMuchError` retry backoff, buffer-pack staging for 120/120 full-pack swaps, and LIS-minimal within-pack reordering.

## Quick Start

### Dev Mode (Backend + Vite HMR)
```powershell
.\start.ps1
```
Open `http://localhost:5173`.

### Single-Server Mode (Backend serves built frontend)
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Open `http://127.0.0.1:8000`.
