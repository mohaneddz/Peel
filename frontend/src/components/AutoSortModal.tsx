import React, { useState } from 'react';
import {
  Grid2x2,
  Layers,
  Loader2,
  Palette,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Type,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AutoSortResponse,
  AutoSortStrategy,
  LoadedPack,
  PackRuleConfig,
  PackRuleType,
} from '../types';

interface AutoSortModalProps {
  packs: LoadedPack[];
  onClose: () => void;
  onApplyDraft: (res: AutoSortResponse) => void;
}

const STRATEGIES: {
  id: AutoSortStrategy;
  name: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    id: 'similarity_chain',
    name: 'Visual Similarity Chain',
    desc: 'Walks nearest visual neighbors so related memes sit directly next to each other.',
    icon: <Sparkles className="w-4 h-4 text-violet-400" />,
  },
  {
    id: 'cluster_groups',
    name: 'Meme Clusters',
    desc: 'Groups stickers into visual/template families and orders clusters by size.',
    icon: <Grid2x2 className="w-4 h-4 text-fuchsia-400" />,
  },
  {
    id: 'background_type',
    name: 'Background Style',
    desc: 'Separates transparent, white-bg, dark-bg, and full-bleed memes cleanly.',
    icon: <Layers className="w-4 h-4 text-cyan-400" />,
  },
  {
    id: 'color_spectrum',
    name: 'Color Spectrum',
    desc: 'Flows smoothly from monochrome/white stickers through a full hue rainbow.',
    icon: <Palette className="w-4 h-4 text-emerald-400" />,
  },
  {
    id: 'text_split',
    name: 'No-Text vs. Text Memes',
    desc: 'Uses OCR to separate clean reaction images from captioned text memes.',
    icon: <Type className="w-4 h-4 text-amber-400" />,
  },
  {
    id: 'emotion',
    name: 'Emotion & Vibe (Emoji)',
    desc: 'Groups by emotional tone (laughing, love, shock, cool, angry, sad, thinking) and similarity-chains each group.',
    icon: <Smile className="w-4 h-4 text-[#D7FA79]" />,
  },
  {
    id: 'rule_distribute',
    name: 'Rule-Based Pack Organizer',
    desc: 'Assign rules per pack (e.g. White BG only, No Text only, Prioritize Transparent) and auto-route across packs!',
    icon: <SlidersHorizontal className="w-4 h-4 text-sky-400" />,
  },
];

const RULE_OPTIONS: { value: PackRuleType; label: string }[] = [
  { value: 'keep_order', label: 'Keep Close to Current Order' },
  { value: 'white_bg_only', label: 'White Background Only' },
  { value: 'no_text_only', label: 'Zero Text Stickers Only' },
  { value: 'prioritize_transparent', label: 'Prioritize Transparent BG' },
  { value: 'text_only', label: 'Text Memes Only' },
  { value: 'overflow', label: 'Overflow / Catch-all' },
];

export const AutoSortModal: React.FC<AutoSortModalProps> = ({
  packs,
  onClose,
  onApplyDraft,
}) => {
  const [strategy, setStrategy] = useState<AutoSortStrategy>('similarity_chain');
  const [scope, setScope] = useState<'per_pack' | 'across_packs'>('per_pack');
  const [rules, setRules] = useState<PackRuleConfig[]>(() =>
    packs.map((p) => ({
      short_name: p.short_name,
      rule: 'keep_order',
      max_capacity: 120,
    }))
  );
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRuleChange = (slug: string, rule: PackRuleType) => {
    setRules((prev) => prev.map((r) => (r.short_name === slug ? { ...r, rule } : r)));
  };

  const handleRun = async () => {
    setError(null);
    setRunning(true);
    try {
      const res = await api.autoSort({
        packs: packs.map((p) => ({
          short_name: p.short_name,
          doc_ids: p.stickers.map((s) => s.doc_id),
          emojis_by_doc: Object.fromEntries(p.stickers.map((s) => [s.doc_id, s.emojis])),
        })),
        strategy,
        scope,
        rules: strategy === 'rule_distribute' ? rules : undefined,
      });
      onApplyDraft(res);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-sort failed');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-zinc-900 border border-zinc-800 rounded-2xl shadow-2xl flex flex-col max-h-[88vh] overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Wand2 className="w-5 h-5 text-violet-400" />
            <div>
              <h2 className="text-base font-semibold text-white">Smart Auto-Sort &amp; Organize</h2>
              <p className="text-xs text-zinc-400">
                Changes are applied to your local draft first — undo anytime before applying to
                Telegram
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {STRATEGIES.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStrategy(s.id)}
                className={`text-left p-3.5 rounded-xl border transition cursor-pointer ${
                  strategy === s.id
                    ? 'bg-[#D7FA79]/12 border-[#D7FA79]'
                    : 'bg-[#0B0B0D]/80 border-white/[0.08] hover:border-white/[0.2]'
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  {s.icon}
                  <span className="text-xs font-semibold text-white">{s.name}</span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">{s.desc}</p>
              </button>
            ))}
          </div>

          {strategy !== 'rule_distribute' ? (
            <div className="p-3.5 rounded-xl bg-zinc-950/70 border border-zinc-800 flex items-center justify-between">
              <div>
                <div className="text-xs font-medium text-white">Sorting Scope</div>
                <div className="text-[11px] text-zinc-400">
                  Keep stickers in their current pack, or redistribute globally across all loaded
                  packs
                </div>
              </div>
              <div className="flex bg-zinc-900 p-1 rounded-lg border border-zinc-800">
                <button
                  type="button"
                  onClick={() => setScope('per_pack')}
                  className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer ${
                    scope === 'per_pack' ? 'bg-[#D7FA79] text-[#141512]' : 'text-zinc-400'
                  }`}
                >
                  Per Pack
                </button>
                <button
                  type="button"
                  onClick={() => setScope('across_packs')}
                  className={`px-3 py-1 rounded-md text-xs font-bold cursor-pointer ${
                    scope === 'across_packs' ? 'bg-[#D7FA79] text-[#141512]' : 'text-zinc-400'
                  }`}
                >
                  Across Packs
                </button>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-xl bg-zinc-950/70 border border-zinc-800 space-y-3">
              <div className="text-xs font-semibold text-white">Assign Rules Per Pack</div>
              <div className="space-y-2">
                {packs.map((p) => {
                  const cfg = rules.find((r) => r.short_name === p.short_name);
                  return (
                    <div
                      key={p.short_name}
                      className="flex items-center justify-between gap-3 bg-zinc-900/90 px-3 py-2 rounded-lg border border-zinc-800"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-white truncate">{p.title}</div>
                        <div className="text-[10px] text-zinc-500 font-mono">
                          {p.stickers.length}/120 stickers
                        </div>
                      </div>
                      <select
                        value={cfg?.rule || 'keep_order'}
                        onChange={(e) =>
                          handleRuleChange(p.short_name, e.target.value as PackRuleType)
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-violet-500"
                      >
                        {RULE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-zinc-800 bg-zinc-950/60 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={running}
            onClick={handleRun}
            className="px-5 py-2 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] disabled:opacity-50 text-[#141512] text-xs font-extrabold flex items-center gap-2 cursor-pointer"
          >
            {running ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
            {running ? 'Analyzing & Sorting...' : 'Apply to Draft'}
          </button>
        </div>
      </div>
    </div>
  );
};
