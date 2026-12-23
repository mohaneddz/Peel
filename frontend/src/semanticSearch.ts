import type { StickerAnalysis, StickerItem } from './types';

const LS_CAPTIONS = 'peel_ai_captions_v1';

// Rich emoji -> semantic concepts dictionary
const EMOJI_CONCEPTS: Record<string, string[]> = {
  '🐱': ['cat', 'kitty', 'kitten', 'feline', 'animal', 'pet'],
  '🐈': ['cat', 'kitty', 'kitten', 'feline', 'animal', 'pet'],
  '🐈‍⬛': ['black', 'cat', 'kitty', 'kitten', 'feline', 'animal'],
  '😺': ['cat', 'happy', 'smile', 'animal'],
  '😸': ['cat', 'grin', 'happy', 'laugh', 'animal'],
  '😹': ['cat', 'laugh', 'funny', 'crying', 'animal'],
  '😻': ['cat', 'love', 'heart', 'cute', 'animal'],
  '😼': ['cat', 'smirk', 'smug', 'animal'],
  '😽': ['cat', 'kiss', 'cute', 'animal'],
  '🙀': ['cat', 'shocked', 'scared', 'surprised', 'animal'],
  '😿': ['cat', 'sad', 'crying', 'tears', 'animal'],
  '😾': ['cat', 'angry', 'mad', 'grumpy', 'animal'],
  '🐶': ['dog', 'puppy', 'doggo', 'animal', 'pet'],
  '🐕': ['dog', 'puppy', 'doggo', 'animal', 'pet'],
  '🦊': ['fox', 'animal'],
  '🐻': ['bear', 'animal', 'cute'],
  '🐼': ['panda', 'bear', 'animal', 'cute'],
  '🦁': ['lion', 'cat', 'animal'],
  '🐯': ['tiger', 'cat', 'animal'],
  '🐮': ['cow', 'animal'],
  '🐷': ['pig', 'animal'],
  '🐸': ['frog', 'pepe', 'animal'],
  '🐵': ['monkey', 'ape', 'animal'],
  '🐒': ['monkey', 'ape', 'animal'],
  '🦍': ['gorilla', 'ape', 'monkey', 'animal'],
  '🐰': ['rabbit', 'bunny', 'animal', 'cute'],
  '🐦': ['bird', 'animal'],
  '🦅': ['eagle', 'bird', 'animal'],
  '🐧': ['penguin', 'bird', 'animal'],
  '🦉': ['owl', 'bird', 'animal'],
  '🦈': ['shark', 'fish', 'animal'],
  '🐘': ['elephant', 'animal'],
  '🐴': ['horse', 'animal'],
  '🦝': ['raccoon', 'animal'],
  '😂': ['laugh', 'funny', 'lol', 'hilarious', 'crying'],
  '🤣': ['laugh', 'funny', 'lol', 'hilarious'],
  '😭': ['cry', 'crying', 'sad', 'tears', 'sob'],
  '😢': ['sad', 'cry', 'tears', 'upset'],
  '🥺': ['cute', 'pleading', 'sad', 'puppy', 'pookie', 'wholesome'],
  '😡': ['angry', 'mad', 'rage', 'furious'],
  '🤬': ['angry', 'mad', 'rage', 'swearing', 'cursed'],
  '💀': ['skull', 'dead', 'cursed', 'skeleton', 'cooked'],
  '☠️': ['skull', 'dead', 'cursed', 'skeleton'],
  '🔥': ['fire', 'lit', 'hot', 'epic'],
  '❤️': ['heart', 'love', 'cute', 'wholesome'],
  '💖': ['heart', 'love', 'cute', 'pink'],
  '💔': ['heartbreak', 'sad', 'broken'],
  '😍': ['love', 'heart', 'cute', 'eyes'],
  '🥰': ['love', 'cute', 'wholesome', 'pookie'],
  '😊': ['happy', 'smile', 'cute', 'wholesome'],
  '🙂': ['smile', 'okay', 'fine'],
  '😐': ['neutral', 'blank', 'stare', 'speechless', 'deadpan'],
  '😑': ['blank', 'annoyed', 'unimpressed', 'deadpan'],
  '😶': ['speechless', 'silent', 'quiet'],
  '🗿': ['moai', 'stone', 'bruh', 'speechless', 'deadpan'],
  '🤔': ['thinking', 'think', 'confused', 'hmm'],
  '🤨': ['suspicious', 'sus', 'eyebrow', 'confused'],
  '👀': ['eyes', 'looking', 'staring', 'watching'],
  '😱': ['shocked', 'scared', 'scream', 'horror'],
  '😳': ['flushed', 'blush', 'embarrassed', 'shocked'],
  '🤯': ['mindblown', 'shocked', 'crazy'],
  '😈': ['evil', 'devil', 'cursed', 'mischievous'],
  '🤡': ['clown', 'funny', 'dumb', 'silly'],
  '👍': ['thumbsup', 'good', 'yes', 'ok', 'approve'],
  '👎': ['thumbsdown', 'bad', 'no'],
  '🙏': ['please', 'pray', 'beg'],
  '⚡': ['anime', 'lightning', 'energy'],
  '🎮': ['game', 'gaming', 'video'],
  '✂️': ['cutout', 'transparent', 'cropped'],
  '📺': ['cartoon', 'tv', 'show'],
  '💬': ['text', 'caption', 'meme', 'yapping'],
  '🍎': ['apple', 'red', 'fruit'],
};

const SYNONYMS: Record<string, string[]> = {
  grey: ['gray', 'silver', 'ash', 'monochrome'],
  gray: ['grey', 'silver', 'ash', 'monochrome'],
  cat: ['kitty', 'kitten', 'feline', 'meow', 'critter'],
  kitten: ['cat', 'kitty', 'feline'],
  kitty: ['cat', 'kitten', 'feline'],
  dog: ['puppy', 'pup', 'doggo', 'hound'],
  puppy: ['dog', 'pup', 'doggo'],
  orange: ['ginger', 'amber', 'tangerine'],
  black: ['dark', 'noir', 'shadow'],
  dark: ['black', 'shadow', 'night'],
  white: ['bright', 'light', 'pale', 'snow'],
  cute: ['wholesome', 'pookie', 'adorable', 'sweet', 'cozy', 'cutie'],
  pookie: ['cute', 'wholesome', 'adorable', 'cutie'],
  cursed: ['cooked', 'unhinged', 'creepy', 'scary', 'horror', 'absurd', 'chaotic'],
  cooked: ['cursed', 'unhinged', 'creepy', 'chaotic'],
  angry: ['mad', 'rage', 'furious', 'pissed'],
  mad: ['angry', 'rage', 'furious'],
  sad: ['crying', 'cry', 'tears', 'depressed', 'upset'],
  crying: ['sad', 'cry', 'tears', 'sob'],
  happy: ['smile', 'smiling', 'joy', 'excited'],
  funny: ['laugh', 'lol', 'hilarious', 'meme'],
  anime: ['manga', 'weeb', 'otaku'],
  manga: ['anime', 'weeb', 'panel'],
  weeb: ['anime', 'manga'],
  game: ['gaming', 'video', 'gamer'],
  gaming: ['game', 'video', 'gamer'],
  cartoon: ['toons', 'comic', 'drawn'],
  arabic: ['arabi', 'dz', 'algerian'],
  cutout: ['cropped', 'transparent', 'floating'],
  transparent: ['cutout', 'cropped'],
  notext: ['speechless', 'clean'],
  speechless: ['notext', 'silent', 'blank'],
  text: ['yapping', 'caption', 'meme'],
};

const COLOR_WORDS = new Set([
  'grey', 'gray', 'white', 'black', 'dark', 'red', 'orange', 'yellow',
  'green', 'blue', 'purple', 'violet', 'pink', 'brown', 'tan', 'cyan',
]);

// Cache of doc_id -> detected color tags from real thumbnail pixels
const pixelColorCache = new Map<string, string[]>();
const pendingColorExtract = new Set<string>();

function rgbToColorTags(r: number, g: number, b: number): string[] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));

  if (l < 0.16) return ['black', 'dark'];
  if (l > 0.86 && s < 0.18) return ['white'];
  if (s < 0.16) {
    if (l < 0.32) return ['dark', 'grey', 'gray'];
    if (l > 0.72) return ['grey', 'gray', 'white'];
    return ['grey', 'gray'];
  }

  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  if (h < 15 || h >= 345) return l < 0.35 ? ['red', 'brown'] : l > 0.7 ? ['pink', 'red'] : ['red'];
  if (h < 42) return l < 0.42 ? ['brown', 'orange'] : ['orange', 'tan'];
  if (h < 68) return l < 0.4 ? ['brown', 'yellow'] : ['yellow'];
  if (h < 165) return ['green'];
  if (h < 200) return ['cyan', 'blue'];
  if (h < 255) return ['blue'];
  if (h < 305) return ['purple', 'violet'];
  return ['pink', 'purple'];
}

export function hexToColorTags(hex?: string | null): string[] {
  if (!hex || !hex.startsWith('#') || hex.length < 7) return [];
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return [];
  return rgbToColorTags(r, g, b);
}

/**
 * Lazily extracts real multi-bucket color tags from a sticker's thumbnail pixels
 * on a tiny 12x12 offscreen canvas (<0.1ms per sticker).
 */
export function ensurePixelColors(docId: string, previewUrl: string, onDone?: () => void): void {
  if (!previewUrl || pixelColorCache.has(docId) || pendingColorExtract.has(docId)) return;
  pendingColorExtract.add(docId);

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 12;
      canvas.height = 12;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0, 12, 12);
        const data = ctx.getImageData(0, 0, 12, 12).data;
        const counts: Record<string, number> = {};
        let visiblePixels = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] < 40) continue;
          visiblePixels++;
          for (const tag of rgbToColorTags(data[i], data[i + 1], data[i + 2])) {
            counts[tag] = (counts[tag] || 0) + 1;
          }
        }
        const tags: string[] = [];
        if (visiblePixels > 0) {
          // Include any color present in >= 14% of visible pixels (captures grey cat on colored bg!)
          for (const [tag, cnt] of Object.entries(counts)) {
            if (cnt / visiblePixels >= 0.14) {
              tags.push(tag);
            }
          }
        }
        pixelColorCache.set(docId, tags);
        onDone?.();
      }
    } catch {
      pixelColorCache.set(docId, []);
    } finally {
      pendingColorExtract.delete(docId);
    }
  };
  img.onerror = () => {
    pendingColorExtract.delete(docId);
  };
  img.src = previewUrl;
}

export function loadAiCaptions(): Record<string, string> {
  try {
    const raw = localStorage.getItem(LS_CAPTIONS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveAiCaptions(captions: Record<string, string>): void {
  try {
    localStorage.setItem(LS_CAPTIONS, JSON.stringify(captions));
  } catch {
    // ignore storage quota
  }
}

export function scoreStickerSemantic(
  sticker: StickerItem,
  packTitle: string,
  analysis: StickerAnalysis | undefined,
  aiCaption: string | undefined,
  rawQuery: string
): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;

  // Direct doc_id or exact emoji match
  if (sticker.doc_id.includes(q) || sticker.emojis.some((e) => e.includes(q))) {
    return 100;
  }

  // Build searchable bag of semantic text + color tags
  const parts: string[] = [];
  if (aiCaption) parts.push(aiCaption.toLowerCase());
  if (analysis?.detected_text) parts.push(analysis.detected_text.toLowerCase());
  if (sticker.keywords.length > 0) parts.push(sticker.keywords.join(' ').toLowerCase());
  if (packTitle) parts.push(packTitle.toLowerCase().replace(/_/g, ' '));
  if (analysis?.subject_tags?.length) parts.push(analysis.subject_tags.join(' ').toLowerCase());
  if (analysis?.emotion) parts.push(analysis.emotion.toLowerCase());
  if (analysis?.visual_style) parts.push(analysis.visual_style.toLowerCase());
  if (analysis?.background_type) parts.push(analysis.background_type.toLowerCase());

  for (const em of sticker.emojis) {
    const concepts = EMOJI_CONCEPTS[em];
    if (concepts) parts.push(concepts.join(' '));
  }

  const colorTags = new Set<string>([
    ...(pixelColorCache.get(sticker.doc_id) || []),
    ...hexToColorTags(analysis?.dominant_hex),
  ]);
  if (colorTags.size > 0) {
    parts.push(Array.from(colorTags).join(' '));
  }

  const haystack = parts.join(' ');

  // Exact full phrase boost
  if (haystack.includes(q)) {
    return 95;
  }

  // Multi-token semantic AND matching with synonym expansion
  const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
  if (tokens.length === 0) return 0;

  let score = 0;
  for (const tok of tokens) {
    const candidates = [tok, ...(SYNONYMS[tok] || [])];
    let matched = false;
    for (const c of candidates) {
      if (COLOR_WORDS.has(c) && colorTags.has(c)) {
        score += c === tok ? 28 : 22;
        matched = true;
        break;
      }
      if (aiCaption && aiCaption.toLowerCase().includes(c)) {
        score += c === tok ? 35 : 26;
        matched = true;
        break;
      }
      if (haystack.includes(c)) {
        score += c === tok ? 22 : 16;
        matched = true;
        break;
      }
    }
    if (!matched) {
      return 0; // All meaningful query words must match semantically!
    }
  }

  return score;
}
