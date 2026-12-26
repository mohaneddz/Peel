![peel.](screenshots/cover.jpg)

# peel.

**Documentation:** [docs.mohaned.space/peel](https://docs.mohaned.space/peel)

**Stickers. Sorted.** Peel is a tactile, visual web studio for organizing, deduplicating, analyzing, auto-sorting, and syncing Telegram sticker packs without touching sticker creation or image editing.

Connect your Telegram account, load all your packs side-by-side, drag and drop stickers across packs, catch exact and near-duplicates, search semantically by color, emoji, or OCR text, auto-organize into balanced packs, export shareable pack posters, and sync minimal diffs safely back to Telegram.

## Tech stack

**Frontend**

![React](https://img.shields.io/badge/React_19-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS_4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
![dnd-kit](https://img.shields.io/badge/dnd--kit-141512?style=for-the-badge)
![Lottie](https://img.shields.io/badge/Lottie_Web-00DDB3?style=for-the-badge)

**Backend & Telegram**

![Python](https://img.shields.io/badge/Python_3.13-3776AB?style=for-the-badge&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Telethon](https://img.shields.io/badge/Telethon_MTProto-26A5E4?style=for-the-badge&logo=telegram&logoColor=white)
![Pydantic](https://img.shields.io/badge/Pydantic_v2-E92063?style=for-the-badge&logo=pydantic&logoColor=white)

**Vision & AI**

![OpenCV](https://img.shields.io/badge/OpenCV-5C3EE8?style=for-the-badge&logo=opencv&logoColor=white)
![RapidOCR](https://img.shields.io/badge/RapidOCR-D7FA79?style=for-the-badge&logoColor=black)
![scikit-learn](https://img.shields.io/badge/scikit--learn-F7931E?style=for-the-badge&logo=scikitlearn&logoColor=white)
![Pillow](https://img.shields.io/badge/Pillow-3776AB?style=for-the-badge)
![Groq](https://img.shields.io/badge/Groq_Free_Tier-F55036?style=for-the-badge)

**Tooling**

![Uvicorn](https://img.shields.io/badge/Uvicorn-499848?style=for-the-badge)
![Vercel](https://img.shields.io/badge/Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)

## Screenshots

<table>
  <tr>
    <td align="center"><img src="screenshots/01-login.jpg" width="280"/><br/>Telegram Login & Session Auth</td>
    <td align="center"><img src="screenshots/02-pack-selector.jpg" width="280"/><br/>Your Packs Selector</td>
    <td align="center"><img src="screenshots/03-library.jpg" width="280"/><br/>All Stickers Library</td>
  </tr>
  <tr>
    <td align="center"><img src="screenshots/04-board.jpg" width="280"/><br/>Ripped-Paper Sticker Board</td>
    <td align="center"><img src="screenshots/05-semantic-search.jpg" width="280"/><br/>Semantic, Color & OCR Search</td>
    <td align="center"><img src="screenshots/06-duplicates.jpg" width="280"/><br/>Duplicates & Smart Swap</td>
  </tr>
  <tr>
    <td align="center"><img src="screenshots/07-auto-organize.jpg" width="280"/><br/>Auto-Organize & Groq AI</td>
    <td align="center"><img src="screenshots/08-pack-settings.jpg" width="280"/><br/>Pack Settings & Poster Export</td>
    <td></td>
  </tr>
</table>

## Features

- **All Stickers Library & Sticker Board**: Browse all loaded packs in a fast grid or side-by-side multi-pack columns (`Cols 2-5`, resizable width, collapsible sidebar, hideable packs) with multi-select drag-and-drop and full Undo/Redo (`Ctrl+Z` / `Ctrl+Y`).
- **Semantic, Color & OCR Search**: Search naturally by color + subject (`"grey cat"`, `"orange kitten"`, `"dark cursed"`), emoji concepts, pack titles, Telegram keywords, multilingual CPU OCR (`RapidOCR`), and optional 1-click Groq Vision captioning.
- **Duplicates & Smart Swap**: Dedicated full-page split-pane detector separating exact duplicates, near-duplicates, and meme text variations, with 1-click Move Beside, Make Adjacent, Smart Replacement suggestions, and Retain-as-Intentional memory.
- **Auto-Organize & Automatic Pack Creation**: 4 modes (Rule-Based, AI Cluster Discovery, Natural Language, Hybrid) with optional free-tier Groq integration, overflow splitting, review queue, and live before/after pack previews.
- **Complete Pack Management & Poster Export**: Create, rename, duplicate, merge, split, delete (with backups), upload/convert custom covers (`100x100 PNG <= 128 KB`), import via Telegram URL, export ZIP archives, or export a single high-res Peel Poster PNG of any pack.
- **Safe Selective Telegram Sync**: Dry-run per-pack and per-change diff review, LIS-minimal reordering, automatic pre-sync backups (`backend/.backups/`), conflict detection, and resumable rate-limit handling.

## Quick start

### Dev mode (Backend + Vite HMR)

```powershell
.\start.ps1
```

Open `http://localhost:5173`.

### Single-server mode (Backend serves built frontend)

```powershell
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open `http://127.0.0.1:8000`.

### Optional Groq AI configuration

Copy `backend/.env.example` to `backend/.env` and set your free-tier `GROQ_API_KEY` (or configure it inside the Auto-Organize workspace). Peel also runs 100% locally without Groq.

## Hosting for several users

The static app can live on Vercel, but the API has to be a single long-running process: Telegram revokes a session that connects from two places at once. With `PEEL_HOSTED=1` every signed-in user gets their own connection and private favourites, presets, backups and Groq key, carried by an encrypted cookie. Server setup is in [`deploy/README.md`](deploy/README.md).

Run the tests from `backend/` with `python -m unittest discover tests`.

## Notes & API limitations

See [API_LIMITATIONS.md](API_LIMITATIONS.md) for Telegram MTProto constraints (120-sticker cap per pack, immutable short names, read-only unowned packs, and single-IP session requirements).
