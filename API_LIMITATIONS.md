# Telegram API Capabilities & Limitations

Peel talks directly to Telegram's MTProto API via Telethon using the signed-in user's account permissions. Every feature in Peel maps to real Telegram API calls — nothing is simulated.

## Supported Native Operations
- **Pack Listing & Loading**: `messages.GetMyStickersRequest`, `messages.GetStickerSetRequest`
- **Pack Creation / Duplication / Splitting**: `stickers.CreateStickerSetRequest`, `stickers.CheckShortNameRequest`, `stickers.SuggestShortNameRequest`
- **Pack Renaming (Display Title)**: `stickers.RenameStickerSetRequest`
- **Pack Deletion (Owned Packs)**: `stickers.DeleteStickerSetRequest`
- **Pack Cover Change / Reset**: `stickers.SetStickerSetThumbRequest` (custom image converted to 100x100 PNG <= 128 KB and uploaded via `messages.UploadMediaRequest`, existing sticker selected by document, or reset to default with `thumb=None`)
- **Sticker Add / Copy**: `stickers.AddStickerToSetRequest`
- **Sticker Reorder**: `stickers.ChangeStickerPositionRequest` (optimized via Longest Increasing Subsequence for minimal API calls)
- **Sticker Emoji & Keyword Editing**: `stickers.ChangeStickerRequest`
- **Sticker Removal**: `stickers.RemoveStickerFromSetRequest`
- **Importing External Packs**: `messages.GetStickerSetRequest` by `t.me/addstickers/<short_name>` (loaded as read-only if not owned; stickers can be viewed, exported, or copied into owned packs)

## Real Telegram API Limitations
1. **120-Sticker Pack Capacity**: Telegram enforces a hard maximum of **120 static/video/animated stickers** per regular sticker pack. Peel validates capacity before syncing and supports automatic overflow splitting or buffer-pack staging for 120/120 swaps.
2. **Pack Short Name (URL Slug) Is Immutable**: Telegram allows renaming a pack's display `title`, but `short_name` (`t.me/addstickers/<short_name>`) cannot be changed after creation. Changing a slug requires duplicating into a new pack.
3. **Empty Packs Cannot Be Created**: `CreateStickerSetRequest` requires at least **1 initial sticker**. Peel requires selecting at least one seed sticker when creating a new pack.
4. **Cross-Pack Moves Assign New Document IDs**: Telegram has no atomic "move between packs" RPC. Moving a sticker requires `AddStickerToSetRequest` on the destination pack (which assigns a new `document_id`), followed by `RemoveStickerFromSetRequest` on the source pack. Peel always copies & verifies before removing.
5. **External / Unowned Packs Are Read-Only**: Only the pack's `creator` can reorder, edit, rename, delete, or change covers. Imported external packs are marked read-only in Peel, though you can freely copy stickers from them into your own packs, export ZIPs, or organize them in local Virtual Collections.
6. **Permanent Deletions & Restoration Scope**:
   - Restoring **order, emojis, keywords, title, and covers** on existing packs is fully supported from Peel's pre-sync backups.
   - If a sticker was removed or an entire pack was deleted on Telegram, its original Telegram `document_id` / `short_name` cannot be "un-deleted" in place. Peel preserves cached media and manifests in `backend/.backups/` so removed stickers can be re-added as new stickers (if cached locally) or re-created into a new pack.
7. **Rate Limits (`FloodWaitError` & `StickersTooMuchError`)**: Heavy batch operations may trigger Telegram flood waits or brief slot-release delays after deletions. Peel handles both with real backoff, progress logging, and resumable retry of failed operations without repeating succeeded ones.
8. **Global Sticker Keyword Search**: Telegram's own global keyword search indexing can lag or ignore custom keywords on user packs; Peel's local search indexes emojis, keywords, and local multilingual OCR text immediately.
