# Telegram Sticker Studio

A visual web studio for organizing, deduplicating, analyzing, and auto-sorting Telegram sticker packs — with live drag-and-drop, cross-pack swaps, OCR meme text detection, visual similarity clustering, and a safe LIS-minimal Apply engine.

## Features

- **Flexible Telegram Auth**:
  - **Browser Login**: Enter `API ID`, `API Hash`, and phone number (with OTP + optional 2FA password).
  - **Local Session Quick-Connect**: Point directly to an existing local `api.json` and Telethon `.session` file (read in-place; never copied or committed).
  - **Session String**: Reconnect instantly using a Telethon `StringSession`.
- **Visual Multi-Pack Workspace**:
  - Load multiple owned packs side-by-side (`Split Columns` or `Focused Pack` view).
  - Drag-and-drop stickers within packs and across packs (`@dnd-kit`), with full Undo/Redo (`Ctrl+Z` / `Ctrl+Y`).
  - Multi-select stickers for **1-click Swap** (even across packs), bulk move, or bulk remove.
  - Inline **Inspector Panel** with checkerboard/white/dark backdrop preview, emoji & keyword editor, slot jump, and top visually similar stickers across all loaded packs.
- **Visual Analysis & Smart Sorting**:
  - **Perceptual Hashing (`dHash` + `pHash`) & Visual Embeddings**: Cross-pack duplicate & near-duplicate finder with adjustable similarity slider.
  - **Background Classifier**: Automatically tags `transparent`, `white`, `dark`, and `colored` backgrounds.
  - **Local OCR (`RapidOCR`)**: Detects text vs. zero-text stickers and makes meme text searchable across all loaded packs.
  - **6 Auto-Sort Strategies**: Visual Similarity Chain, Meme Clusters, Background Style, Color Spectrum, No-Text vs. Text Memes, and **Rule-Based Pack Organizer** (e.g., White BG only, Zero Text only, Prioritize Transparent).
- **Safe Live Apply Engine**:
  - Dry-run diff preview before touching Telegram (exact counts of transfers, LIS-minimal reorder moves, metadata updates, and removals).
  - Automatic timestamped backup manifest (`backend/.backups/`) before execution.
  - Copy-then-remove cross-pack transfers preserving emojis & keywords, retry on `StickersTooMuchError`, and automatic buffer-pack staging to break 120/120 full-pack swap deadlocks.

## Quick Start

### One-command dev launch (Backend + Vite HMR)
```powershell
.\start.ps1
```
Then open `http://localhost:5173`.

### Single-server production mode (Backend serves built frontend)
```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Then open `http://127.0.0.1:8000`.
