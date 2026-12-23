import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  GitMerge,
  KeyRound,
  Layers,
  Loader2,
  Lock,
  Plus,
  Rocket,
  Save,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Unlock,
  Wand2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  AutoOrganizeResponse,
  GroqStatus,
  LoadedPack,
  OrganizeMode,
  OrganizePreset,
  OrganizeRule,
  ProposedPack,
  RuleCondition,
  StickerAnalysis,
  StickerItem,
} from '../types';

interface AutoOrganizePageProps {
  packs: LoadedPack[];
  selectedDocIds: string[];
  stickerLookup: Map<string, { sticker: StickerItem; packTitle: string; packSlug: string; index: number }>;
  analysisMap: Record<string, StickerAnalysis>;
  onStageIntoDraft: (proposedPacks: ProposedPack[]) => void;
  onPackCreatedLive: (pack: LoadedPack) => void;
  onAnalysisCorrected: (docId: string, patch: Partial<StickerAnalysis>) => void;
  onToast: (msg: string) => void;
}

const DEFAULT_RULE = (): OrganizeRule => ({
  id: `rule-${Math.random().toString(36).slice(2, 8)}`,
  name: 'White Background Pack',
  target_pack_short_name: null,
  priority: 100,
  logic: 'AND',
  conditions: [{ field: 'background_type', operator: 'eq', value: 'white', negate: false }],
});

export const AutoOrganizePage: React.FC<AutoOrganizePageProps> = ({
  packs,
  selectedDocIds,
  stickerLookup,
  analysisMap,
  onStageIntoDraft,
  onPackCreatedLive,
  onAnalysisCorrected,
  onToast,
}) => {
  const [mode, setMode] = useState<OrganizeMode>('hybrid');
  const [prompt, setPrompt] = useState(
    'Put white background stickers in one pack, zero-text cat memes in another, and Arabic text memes in a third.'
  );
  const [rules, setRules] = useState<OrganizeRule[]>([DEFAULT_RULE()]);
  const [participating, setParticipating] = useState<string[]>(() => packs.map((p) => p.short_name));
  const [lockedPacks, setLockedPacks] = useState<string[]>([]);
  const [desiredCount, setDesiredCount] = useState<string>('');
  const [minSize, setMinSize] = useState(8);
  const [maxSize, setMaxSize] = useState(120);
  const [exclusive, setExclusive] = useState(true);
  const [confThreshold, setConfThreshold] = useState(0.5);
  const [namingPrefix, setNamingPrefix] = useState('Peel');
  const [onlySelected, setOnlySelected] = useState(false);

  // Groq Free-Tier Provider
  const [groq, setGroq] = useState<GroqStatus | null>(null);
  const [useGroq, setUseGroq] = useState(false);
  const [showGroqPanel, setShowGroqPanel] = useState(false);
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [testingGroq, setTestingGroq] = useState(false);

  // Presets
  const [presets, setPresets] = useState<OrganizePreset[]>([]);
  const [presetName, setPresetName] = useState('');

  // Run & Editable Proposal State
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<AutoOrganizeResponse | null>(null);
  const [proposedPacks, setProposedPacks] = useState<ProposedPack[]>([]);
  const [creatingPackId, setCreatingPackId] = useState<string | null>(null);
  const [correctingDocId, setCorrectingDocId] = useState<string | null>(null);

  useEffect(() => {
    api.groqStatus().then((s) => {
      setGroq(s);
      if (s.configured) setUseGroq(true);
    }).catch(() => {});
    api.listPresets().then(setPresets).catch(() => {});
  }, []);

  const handleRun = async () => {
    setRunning(true);
    try {
      const res = await api.runAutoOrganize({
        mode,
        packs: packs.map((p) => ({
          short_name: p.short_name,
          title: p.title,
          is_owned: p.is_owned,
          doc_ids: p.stickers.map((s) => s.doc_id),
          emojis_by_doc: Object.fromEntries(p.stickers.map((s) => [s.doc_id, s.emojis])),
          keywords_by_doc: Object.fromEntries(p.stickers.map((s) => [s.doc_id, s.keywords])),
        })),
        participating_packs: participating,
        locked_packs: lockedPacks,
        locked_stickers: [],
        rules,
        prompt,
        desired_pack_count: desiredCount ? Number(desiredCount) : null,
        min_pack_size: minSize,
        max_pack_size: maxSize,
        exclusive,
        similarity_threshold: 0.72,
        confidence_threshold: confThreshold,
        naming_prefix: namingPrefix,
        use_groq: useGroq && Boolean(groq?.configured),
        only_doc_ids: onlySelected && selectedDocIds.length > 0 ? selectedDocIds : null,
      });
      setResult(res);
      setProposedPacks(res.proposed_packs);
      if (res.used_groq) api.groqStatus().then(setGroq).catch(() => {});
      onToast(
        res.status === 'paused_rate_limit'
          ? 'Groq rate limit reached. Completed with local fallback!'
          : `Proposed ${res.proposed_packs.length} pack(s) across ${res.summary.total_stickers} stickers`
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Auto-Organize failed');
    } finally {
      setRunning(false);
    }
  };

  const handleSavePreset = async () => {
    if (!presetName.trim()) return;
    const list = await api.savePreset({
      id: `preset-${Math.random().toString(36).slice(2, 8)}`,
      name: presetName.trim(),
      description: `${mode} · ${rules.length} rule(s)`,
      mode,
      rules,
      prompt,
      desired_pack_count: desiredCount ? Number(desiredCount) : null,
      min_pack_size: minSize,
      max_pack_size: maxSize,
      exclusive,
      confidence_threshold: confThreshold,
      naming_prefix: namingPrefix,
    });
    setPresets(list);
    setPresetName('');
    onToast('Saved organization preset!');
  };

  const applyPreset = (p: OrganizePreset) => {
    setMode(p.mode);
    setRules(p.rules);
    setPrompt(p.prompt);
    setDesiredCount(p.desired_pack_count ? String(p.desired_pack_count) : '');
    setMinSize(p.min_pack_size);
    setMaxSize(p.max_pack_size);
    setExclusive(p.exclusive);
    setConfThreshold(p.confidence_threshold);
    setNamingPrefix(p.naming_prefix);
    onToast(`Loaded preset "${p.name}"`);
  };

  const handleCreateProposedOnTelegram = async (pp: ProposedPack) => {
    if (!pp.stickers.length) return;
    setCreatingPackId(pp.pack_id);
    try {
      const created = await api.createPack(
        pp.title,
        pp.short_name,
        pp.stickers.slice(0, 120).map((s) => s.doc_id)
      );
      if (pp.cover_doc_id) {
        try {
          await api.setPackCoverSticker(created.short_name, pp.cover_doc_id);
        } catch {
          // cover optional
        }
      }
      onPackCreatedLive(created);
      setProposedPacks((prev) =>
        prev.map((x) =>
          x.pack_id === pp.pack_id
            ? { ...x, is_new: false, existing_short_name: created.short_name }
            : x
        )
      );
      onToast(`Created Telegram pack "${created.title}" (@${created.short_name})!`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Pack creation failed');
    } finally {
      setCreatingPackId(null);
    }
  };

  const handleMergeProposed = (fromId: string, intoId: string) => {
    if (fromId === intoId) return;
    const src = proposedPacks.find((p) => p.pack_id === fromId);
    if (!src) return;
    setProposedPacks((prev) =>
      prev
        .filter((p) => p.pack_id !== fromId)
        .map((p) =>
          p.pack_id === intoId ? { ...p, stickers: [...p.stickers, ...src.stickers].slice(0, 120) } : p
        )
    );
  };

  const handleSplitProposed = (packId: string) => {
    const target = proposedPacks.find((p) => p.pack_id === packId);
    if (!target || target.stickers.length < 2) return;
    const mid = Math.ceil(target.stickers.length / 2);
    const p1 = { ...target, stickers: target.stickers.slice(0, mid) };
    const p2: ProposedPack = {
      ...target,
      pack_id: `${target.pack_id}_b`,
      is_new: true,
      existing_short_name: null,
      title: `${target.title} Pt. 2`,
      short_name: `${target.short_name}_2`,
      stickers: target.stickers.slice(mid),
      cover_doc_id: target.stickers[mid]?.doc_id || null,
    };
    setProposedPacks((prev) => prev.flatMap((p) => (p.pack_id === packId ? [p1, p2] : [p])));
  };

  const addCondition = (ruleIdx: number) => {
    setRules((prev) =>
      prev.map((r, i) =>
        i === ruleIdx
          ? {
              ...r,
              conditions: [
                ...r.conditions,
                { field: 'has_text', operator: 'eq', value: false, negate: false },
              ],
            }
          : r
      )
    );
  };

  const updateCond = (ruleIdx: number, condIdx: number, patch: Partial<RuleCondition>) => {
    setRules((prev) =>
      prev.map((r, i) =>
        i === ruleIdx
          ? {
              ...r,
              conditions: r.conditions.map((c, j) => (j === condIdx ? { ...c, ...patch } : c)),
            }
          : r
      )
    );
  };

  return (
    <div className="flex-1 flex min-h-0 overflow-hidden px-6 pb-6 gap-5">
      {/* LEFT CONFIGURATION PANEL */}
      <aside className="w-[390px] shrink-0 rounded-3xl bg-[#111114] border border-white/[0.08] flex flex-col overflow-hidden">
        <div className="p-4 border-b border-white/[0.06] space-y-2.5 shrink-0">
          <div className="grid grid-cols-2 gap-1.5 bg-[#0B0B0D] p-1 rounded-xl border border-white/[0.08]">
            {(
              [
                ['rule_based', 'Rule-Based'],
                ['ai_discovery', 'AI Discovery'],
                ['natural_language', 'Prompt (NL)'],
                ['hybrid', 'Hybrid'],
              ] as [OrganizeMode, string][]
            ).map(([m, label]) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  mode === m ? 'bg-[#D7FA79] text-[#141512]' : 'text-[#9C9E96] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={running || participating.length === 0}
            onClick={handleRun}
            className="w-full py-2.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] disabled:opacity-40 text-[#141512] text-xs font-extrabold flex items-center justify-center gap-2 transition cursor-pointer"
          >
            {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wand2 className="w-4 h-4" />}
            {running ? 'Analyzing & Building Plan...' : 'Run Auto-Organize Preview'}
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Natural Language Prompt */}
          {(mode === 'natural_language' || mode === 'hybrid') && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-[#C4C6BC] flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-[#D7FA79]" /> Natural Language Instructions
              </label>
              <textarea
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="e.g. Put white background stickers in Mohaned_certainly, zero-text cat memes in a new pack..."
                className="w-full p-2.5 rounded-xl bg-[#0B0B0D] border border-white/[0.09] text-xs text-white focus:outline-none focus:border-[#D7FA79]"
              />
            </div>
          )}

          {/* Boolean Rule Builder */}
          {(mode === 'rule_based' || mode === 'hybrid') && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-[#C4C6BC] flex items-center gap-1.5">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#D7FA79]" /> Rules (Priority Order)
                </span>
                <button
                  type="button"
                  onClick={() => setRules((prev) => [...prev, DEFAULT_RULE()])}
                  className="px-2 py-1 rounded-lg bg-white/[0.07] hover:bg-[#D7FA79] hover:text-[#141512] text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> Add Rule
                </button>
              </div>

              {rules.map((r, rIdx) => (
                <div
                  key={r.id}
                  className="p-3 rounded-2xl bg-[#0B0B0D] border border-white/[0.08] space-y-2"
                >
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={r.name}
                      onChange={(e) =>
                        setRules((prev) =>
                          prev.map((x, i) => (i === rIdx ? { ...x, name: e.target.value } : x))
                        )
                      }
                      className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-xs font-semibold text-white"
                    />
                    <select
                      value={r.logic}
                      onChange={(e) =>
                        setRules((prev) =>
                          prev.map((x, i) =>
                            i === rIdx ? { ...x, logic: e.target.value as 'AND' | 'OR' } : x
                          )
                        )
                      }
                      className="px-1.5 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-[10px] font-bold text-[#D7FA79]"
                    >
                      <option value="AND">AND</option>
                      <option value="OR">OR</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => setRules((prev) => prev.filter((_, i) => i !== rIdx))}
                      className="p-1 text-[#8A8C84] hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <select
                    value={r.target_pack_short_name || ''}
                    onChange={(e) =>
                      setRules((prev) =>
                        prev.map((x, i) =>
                          i === rIdx ? { ...x, target_pack_short_name: e.target.value || null } : x
                        )
                      )
                    }
                    className="w-full px-2 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-[11px] text-[#C4C6BC]"
                  >
                    <option value="">Target: Create New Proposed Pack</option>
                    {packs.filter((p) => p.is_owned).map((p) => (
                      <option key={p.short_name} value={p.short_name}>
                        Target Existing: {p.title}
                      </option>
                    ))}
                  </select>

                  <div className="space-y-1.5">
                    {r.conditions.map((c, cIdx) => (
                      <div key={cIdx} className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => updateCond(rIdx, cIdx, { negate: !c.negate })}
                          className={`px-1.5 py-1 rounded text-[9px] font-extrabold cursor-pointer ${
                            c.negate ? 'bg-rose-500 text-white' : 'bg-white/[0.06] text-[#8A8C84]'
                          }`}
                          title="Toggle NOT"
                        >
                          NOT
                        </button>
                        <select
                          value={c.field}
                          onChange={(e) =>
                            updateCond(rIdx, cIdx, { field: e.target.value as RuleCondition['field'] })
                          }
                          className="flex-1 min-w-0 px-1.5 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-[10px] text-white"
                        >
                          <option value="background_type">Background</option>
                          <option value="has_text">Has Text</option>
                          <option value="visual_style">Visual Style</option>
                          <option value="emotion">Emotion</option>
                          <option value="subject_tag">Subject Tag</option>
                          <option value="text_language">Language (en/fr/ar)</option>
                          <option value="keyword_contains">Keyword / OCR</option>
                          <option value="transparent_ratio">Alpha Ratio &gt;=</option>
                        </select>
                        <input
                          type="text"
                          value={String(c.value)}
                          onChange={(e) => updateCond(rIdx, cIdx, { value: e.target.value })}
                          placeholder="white / true / anime"
                          className="w-24 px-1.5 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-[10px] text-white font-mono-code"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setRules((prev) =>
                              prev.map((x, i) =>
                                i === rIdx
                                  ? { ...x, conditions: x.conditions.filter((_, j) => j !== cIdx) }
                                  : x
                              )
                            )
                          }
                          className="p-0.5 text-[#7A7C74] hover:text-rose-400 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => addCondition(rIdx)}
                      className="text-[10px] text-[#D7FA79] hover:underline cursor-pointer"
                    >
                      + Add Condition
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Participating & Locked Packs */}
          <div className="p-3 rounded-2xl bg-[#0B0B0D] border border-white/[0.08] space-y-2">
            <div className="text-[11px] font-bold text-[#C4C6BC] flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#D7FA79]" /> Participating &amp; Locked Packs
            </div>
            <div className="space-y-1 max-h-36 overflow-y-auto">
              {packs.map((p) => {
                const isPart = participating.includes(p.short_name);
                const isLock = lockedPacks.includes(p.short_name);
                return (
                  <div
                    key={p.short_name}
                    className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-[#141418]"
                  >
                    <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isPart}
                        onChange={() =>
                          setParticipating((prev) =>
                            isPart ? prev.filter((s) => s !== p.short_name) : [...prev, p.short_name]
                          )
                        }
                      />
                      <span className="truncate text-white font-medium">{p.title}</span>
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setLockedPacks((prev) =>
                          isLock ? prev.filter((s) => s !== p.short_name) : [...prev, p.short_name]
                        )
                      }
                      title={isLock ? 'Unlock pack' : 'Lock pack against modification'}
                      className={`p-1 rounded-md cursor-pointer ${
                        isLock ? 'bg-[#D7FA79]/20 text-[#D7FA79]' : 'text-[#7A7C74] hover:text-white'
                      }`}
                    >
                      {isLock ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Pack Sizing, Thresholds & Naming */}
          <div className="p-3 rounded-2xl bg-[#0B0B0D] border border-white/[0.08] space-y-2.5">
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] text-[#8A8C84] mb-0.5">Target Packs</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={desiredCount}
                  onChange={(e) => setDesiredCount(e.target.value)}
                  placeholder="Auto"
                  className="w-full px-2 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-white font-mono-code"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#8A8C84] mb-0.5">Min Size</label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={minSize}
                  onChange={(e) => setMinSize(Number(e.target.value))}
                  className="w-full px-2 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-white font-mono-code"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#8A8C84] mb-0.5">Max (&le;120)</label>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={maxSize}
                  onChange={(e) => setMaxSize(Math.min(120, Number(e.target.value)))}
                  className="w-full px-2 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-white font-mono-code"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] text-[#8A8C84] mb-0.5">Slug Prefix</label>
                <input
                  type="text"
                  value={namingPrefix}
                  onChange={(e) => setNamingPrefix(e.target.value)}
                  className="w-full px-2 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-white font-mono-code"
                />
              </div>
              <div>
                <label className="block text-[10px] text-[#8A8C84] mb-0.5">
                  Review Threshold ({Math.round(confThreshold * 100)}%)
                </label>
                <input
                  type="range"
                  min={0}
                  max={0.9}
                  step={0.05}
                  value={confThreshold}
                  onChange={(e) => setConfThreshold(parseFloat(e.target.value))}
                  className="w-full mt-1.5"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5 pt-1 text-[11px] text-[#C4C6BC]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={exclusive} onChange={(e) => setExclusive(e.target.checked)} />
                Exclusive categories (uncheck to allow multi-pack copies)
              </label>
              {selectedDocIds.length > 0 && (
                <label className="flex items-center gap-2 cursor-pointer text-[#D7FA79]">
                  <input
                    type="checkbox"
                    checked={onlySelected}
                    onChange={(e) => setOnlySelected(e.target.checked)}
                  />
                  Organize only my {selectedDocIds.length} selected sticker(s)
                </label>
              )}
            </div>
          </div>

          {/* Presets */}
          <div className="p-3 rounded-2xl bg-[#0B0B0D] border border-white/[0.08] space-y-2">
            <div className="text-[11px] font-bold text-[#C4C6BC] flex items-center gap-1.5">
              <Bookmark className="w-3.5 h-3.5 text-[#D7FA79]" /> Presets
            </div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="Save current setup as..."
                className="flex-1 px-2 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-white"
              />
              <button
                type="button"
                onClick={handleSavePreset}
                className="px-2.5 py-1 rounded-lg bg-white/[0.08] hover:bg-[#D7FA79] hover:text-[#141512] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Save className="w-3 h-3" /> Save
              </button>
            </div>
            {presets.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {presets.map((pr) => (
                  <div
                    key={pr.id}
                    className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#141418] border border-white/[0.08]"
                  >
                    <button
                      type="button"
                      onClick={() => applyPreset(pr)}
                      className="text-[11px] text-white hover:text-[#D7FA79] font-semibold cursor-pointer"
                    >
                      {pr.name}
                    </button>
                    <button
                      type="button"
                      onClick={async () => setPresets(await api.deletePreset(pr.id))}
                      className="text-[#7A7C74] hover:text-rose-400 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Optional Free-Tier Groq Provider Accordion */}
          <div className="rounded-2xl bg-[#0B0B0D] border border-white/[0.08] overflow-hidden">
            <button
              type="button"
              onClick={() => setShowGroqPanel((v) => !v)}
              className="w-full px-3 py-2.5 flex items-center justify-between text-[11px] font-bold text-white hover:bg-white/[0.03] cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                {showGroqPanel ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                <Cpu className="w-3.5 h-3.5 text-[#D7FA79]" />
                Groq Free-Tier AI (Optional)
              </span>
              <span
                className={`text-[10px] font-mono-code px-1.5 py-0.5 rounded ${
                  groq?.configured ? 'bg-[#D7FA79]/15 text-[#D7FA79]' : 'bg-white/[0.06] text-[#8A8C84]'
                }`}
              >
                {groq?.configured ? 'Connected' : 'Local Only'}
              </span>
            </button>

            {showGroqPanel && (
              <div className="px-3 pb-3 space-y-2.5 border-t border-white/[0.06] pt-2.5">
                <p className="text-[10px] text-[#8A8C84]">
                  Optional free-tier Groq key (stored server-side only). Local CV + OCR always runs
                  locally; Groq only names clusters &amp; compiles prompts using representative samples.
                </p>
                <div className="flex gap-1.5">
                  <div className="relative flex-1">
                    <KeyRound className="w-3 h-3 text-[#8A8C84] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      value={groqKeyInput}
                      onChange={(e) => setGroqKeyInput(e.target.value)}
                      placeholder={groq?.masked_key || 'gsk_...'}
                      className="w-full pl-7 pr-2 py-1.5 rounded-lg bg-[#141418] border border-white/[0.09] text-[11px] font-mono-code text-white"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={testingGroq}
                    onClick={async () => {
                      setTestingGroq(true);
                      try {
                        if (groqKeyInput.trim()) {
                          await api.groqConfigure({ api_key: groqKeyInput.trim() });
                          setGroqKeyInput('');
                        }
                        const tested = await api.groqTest();
                        const st = await api.groqStatus();
                        setGroq(st);
                        setUseGroq(true);
                        onToast(`Groq connected (${tested.model_count} models, ${tested.latency_ms}ms)`);
                      } catch (err) {
                        onToast(err instanceof Error ? err.message : 'Groq test failed');
                      } finally {
                        setTestingGroq(false);
                      }
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-[#D7FA79] text-[#141512] text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
                  >
                    {testingGroq ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                    Test
                  </button>
                </div>

                {groq?.configured && (
                  <>
                    <label className="flex items-center gap-2 text-[11px] text-white cursor-pointer">
                      <input
                        type="checkbox"
                        checked={useGroq}
                        onChange={(e) => setUseGroq(e.target.checked)}
                      />
                      Enable Groq cluster naming &amp; prompt compilation
                    </label>
                    {groq.models.length > 0 && (
                      <select
                        value={groq.selected_model}
                        onChange={async (e) => {
                          const st = await api.groqConfigure({ selected_model: e.target.value });
                          setGroq(st);
                        }}
                        className="w-full px-2 py-1 rounded-lg bg-[#141418] border border-white/[0.08] text-[10px] text-white"
                      >
                        {groq.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.id} {m.is_vision ? '(Vision)' : ''}
                          </option>
                        ))}
                      </select>
                    )}
                    <div className="grid grid-cols-3 gap-1.5 text-[10px] font-mono-code text-[#9C9E96] bg-[#141418] p-2 rounded-lg">
                      <div>Req: {groq.requests_used}</div>
                      <div>Tok: {groq.tokens_used}</div>
                      <div>Cache: {groq.cache_hits}</div>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* RIGHT PREVIEW & PACK CREATION CANVAS */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden gap-4">
        {!result ? (
          <div className="flex-1 rounded-3xl bg-[#111114] border border-white/[0.08] flex flex-col items-center justify-center p-8 text-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-[#D7FA79]/15 border border-[#D7FA79]/40 flex items-center justify-center">
              <Wand2 className="w-6 h-6 text-[#D7FA79]" />
            </div>
            <h3 className="font-display font-extrabold text-xl text-white">
              Auto-Organize &amp; Automatic Pack Creation
            </h3>
            <p className="text-xs text-[#9C9E96] max-w-md">
              Choose Rule-Based, AI Discovery, Natural Language, or Hybrid mode on the left and click{' '}
              <strong className="text-white">Run Auto-Organize Preview</strong>. Nothing touches
              Telegram until you approve and stage or create packs.
            </p>
          </div>
        ) : (
          <>
            {/* Before / After Summary Strip */}
            <div className="p-4 rounded-2xl bg-[#111114] border border-white/[0.08] flex items-center justify-between gap-4 flex-wrap shrink-0">
              <div className="flex items-center gap-4 text-xs flex-wrap">
                <div>
                  <span className="text-[#8A8C84]">Unchanged:</span>{' '}
                  <strong className="text-white">{result.summary.unchanged}</strong>
                </div>
                <div>
                  <span className="text-[#8A8C84]">Moved:</span>{' '}
                  <strong className="text-[#D7FA79]">{result.summary.moved}</strong>
                </div>
                <div>
                  <span className="text-[#8A8C84]">New Packs:</span>{' '}
                  <strong className="text-sky-300">{result.summary.new_packs_count}</strong>
                </div>
                <div>
                  <span className="text-[#8A8C84]">Locked:</span>{' '}
                  <strong className="text-white">{result.summary.locked}</strong>
                </div>
                <div>
                  <span className="text-[#8A8C84]">Review Queue:</span>{' '}
                  <strong className="text-amber-300">{result.review_queue.length}</strong>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onStageIntoDraft(proposedPacks)}
                className="px-4 py-2 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] text-xs font-extrabold flex items-center gap-1.5 cursor-pointer"
              >
                <Check className="w-4 h-4 stroke-[2.8]" />
                Stage Existing Pack Changes into Draft
              </button>
            </div>

            {result.warnings.length > 0 && (
              <div className="px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/35 text-xs text-amber-200 flex items-center gap-2 shrink-0">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{result.warnings.join(' · ')}</span>
              </div>
            )}

            {/* Proposed Packs + Review Queue */}
            <div className="flex-1 overflow-y-auto space-y-4 pr-1">
              {proposedPacks.map((pp) => (
                <div
                  key={pp.pack_id}
                  className="p-4 rounded-2xl bg-[#111114] border border-white/[0.08] space-y-3"
                >
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-12 h-12 rounded-xl checkerboard flex items-center justify-center p-1 shrink-0 border border-white/[0.08]">
                        {pp.cover_doc_id && stickerLookup.get(pp.cover_doc_id) ? (
                          <img
                            src={stickerLookup.get(pp.cover_doc_id)!.sticker.preview_url}
                            alt=""
                            className="max-w-full max-h-full object-contain"
                          />
                        ) : (
                          <Layers className="w-5 h-5 text-[#7A7C74]" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <input
                            type="text"
                            value={pp.title}
                            onChange={(e) =>
                              setProposedPacks((prev) =>
                                prev.map((x) =>
                                  x.pack_id === pp.pack_id ? { ...x, title: e.target.value } : x
                                )
                              )
                            }
                            className="bg-transparent border-b border-transparent hover:border-white/20 focus:border-[#D7FA79] font-display font-extrabold text-base text-white focus:outline-none"
                          />
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              pp.is_new
                                ? 'bg-[#D7FA79]/15 text-[#D7FA79]'
                                : 'bg-white/[0.08] text-[#C4C6BC]'
                            }`}
                          >
                            {pp.is_new ? 'NEW PACK' : 'EXISTING'}
                          </span>
                          <span className="font-mono-code text-[11px] text-[#8A8C84]">
                            {pp.stickers.length} / 120
                          </span>
                        </div>
                        <div className="flex items-center gap-2 text-[11px] text-[#8A8C84]">
                          <input
                            type="text"
                            value={pp.short_name}
                            disabled={!pp.is_new}
                            onChange={(e) =>
                              setProposedPacks((prev) =>
                                prev.map((x) =>
                                  x.pack_id === pp.pack_id ? { ...x, short_name: e.target.value } : x
                                )
                              )
                            }
                            className="font-mono-code bg-transparent text-[#9C9E96] focus:text-white focus:outline-none"
                          />
                          <span>&middot;</span>
                          <span className="truncate">{pp.category_summary}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {pp.is_new && (
                        <button
                          type="button"
                          disabled={creatingPackId === pp.pack_id}
                          onClick={() => handleCreateProposedOnTelegram(pp)}
                          className="px-3 py-1.5 rounded-xl bg-[#D7FA79] hover:bg-[#E3FF94] text-[#141512] text-[11px] font-extrabold flex items-center gap-1 cursor-pointer"
                        >
                          {creatingPackId === pp.pack_id ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Rocket className="w-3 h-3" />
                          )}
                          Create on Telegram
                        </button>
                      )}
                      {proposedPacks.length > 1 && (
                        <select
                          defaultValue=""
                          onChange={(e) => {
                            if (e.target.value) handleMergeProposed(pp.pack_id, e.target.value);
                          }}
                          className="px-2 py-1.5 rounded-xl bg-white/[0.06] border border-white/[0.08] text-[11px] text-white cursor-pointer"
                        >
                          <option value="" disabled>Merge into...</option>
                          {proposedPacks
                            .filter((x) => x.pack_id !== pp.pack_id)
                            .map((x) => (
                              <option key={x.pack_id} value={x.pack_id}>
                                {x.title}
                              </option>
                            ))}
                        </select>
                      )}
                      <button
                        type="button"
                        onClick={() => handleSplitProposed(pp.pack_id)}
                        title="Split proposed pack in half"
                        className="p-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white cursor-pointer"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setProposedPacks((prev) => prev.filter((x) => x.pack_id !== pp.pack_id))
                        }
                        title="Reject proposed pack"
                        className="p-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Sticker Preview Strip with Explainability Tooltips + Click to Correct */}
                  <div className="flex flex-wrap gap-1.5">
                    {pp.stickers.slice(0, 36).map((st) => {
                      const info = stickerLookup.get(st.doc_id);
                      if (!info) return null;
                      return (
                        <button
                          key={`${pp.pack_id}-${st.doc_id}`}
                          type="button"
                          onClick={() => setCorrectingDocId(st.doc_id)}
                          title={`${st.reason} (${Math.round(st.confidence * 100)}%) · Click to correct tags`}
                          className="w-14 h-14 rounded-xl checkerboard-subtle border border-white/[0.07] hover:border-[#D7FA79] p-1 flex items-center justify-center relative cursor-pointer"
                        >
                          <img
                            src={info.sticker.preview_url}
                            alt=""
                            loading="lazy"
                            className="max-w-full max-h-full object-contain"
                          />
                        </button>
                      );
                    })}
                    {pp.stickers.length > 36 && (
                      <div className="w-14 h-14 rounded-xl bg-white/[0.04] border border-white/[0.07] flex items-center justify-center text-[11px] font-mono-code text-[#9C9E96]">
                        +{pp.stickers.length - 36}
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {/* Review Queue */}
              {result.review_queue.length > 0 && (
                <div className="p-4 rounded-2xl bg-amber-500/[0.07] border border-amber-500/35 space-y-3">
                  <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <GitMerge className="w-4 h-4" /> Review Queue ({result.review_queue.length} uncertain
                    stickers)
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
                    {result.review_queue.slice(0, 25).map((rq) => {
                      const info = stickerLookup.get(rq.doc_id);
                      if (!info) return null;
                      return (
                        <div
                          key={rq.doc_id}
                          className="p-2 rounded-xl bg-[#0B0B0D] border border-white/[0.08] space-y-1.5 text-[10px]"
                        >
                          <div className="aspect-square checkerboard rounded-lg p-1 flex items-center justify-center">
                            <img
                              src={info.sticker.preview_url}
                              alt=""
                              className="max-w-full max-h-full object-contain"
                            />
                          </div>
                          <div className="text-amber-200 truncate" title={rq.reason}>
                            {rq.reason}
                          </div>
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              const pid = e.target.value;
                              if (!pid) return;
                              setProposedPacks((prev) =>
                                prev.map((p) =>
                                  p.pack_id === pid
                                    ? {
                                        ...p,
                                        stickers: [
                                          ...p.stickers,
                                          {
                                            doc_id: rq.doc_id,
                                            source_pack: rq.source_pack,
                                            reason: 'Assigned manually from Review Queue',
                                            confidence: 1.0,
                                            is_copy: false,
                                            locked: false,
                                          },
                                        ],
                                      }
                                    : p
                                )
                              );
                              setResult((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      review_queue: prev.review_queue.filter(
                                        (x) => x.doc_id !== rq.doc_id
                                      ),
                                    }
                                  : prev
                              );
                            }}
                            className="w-full px-1.5 py-1 rounded bg-[#141418] border border-white/[0.1] text-white"
                          >
                            <option value="" disabled>Assign to pack...</option>
                            {proposedPacks.map((p) => (
                              <option key={p.pack_id} value={p.pack_id}>
                                {p.title}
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
          </>
        )}
      </div>

      {/* Inline Classification Correction Modal */}
      {correctingDocId && (() => {
        const info = stickerLookup.get(correctingDocId);
        const an = analysisMap[correctingDocId];
        if (!info || !an) return null;
        return (
          <div
            className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setCorrectingDocId(null)}
          >
            <div
              className="w-full max-w-md rounded-3xl bg-[#121215] border border-white/[0.1] p-5 space-y-4 text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-white text-sm">Correct Sticker Classification</span>
                <button
                  onClick={() => setCorrectingDocId(null)}
                  className="text-[#8A8C84] hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex items-center gap-3">
                <img
                  src={info.sticker.preview_url}
                  alt=""
                  className="w-20 h-20 rounded-xl checkerboard p-1 object-contain"
                />
                <div className="space-y-1 text-[#9C9E96]">
                  <div className="text-white font-semibold">{info.packTitle} #{info.index + 1}</div>
                  <div>Style: {an.visual_style || 'unknown'}</div>
                  <div>Emotion: {an.emotion || 'neutral'}</div>
                  <div>Tags: {(an.subject_tags || []).join(', ') || 'none'}</div>
                </div>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const fd = new FormData(e.currentTarget);
                  const patch = {
                    background_type: String(fd.get('bg')) as StickerAnalysis['background_type'],
                    visual_style: String(fd.get('style')) as StickerAnalysis['visual_style'],
                    emotion: String(fd.get('emotion')),
                    has_text: fd.get('has_text') === 'on',
                  };
                  await api.saveAnalysisCorrection({ doc_id: correctingDocId, ...patch });
                  onAnalysisCorrected(correctingDocId, { ...patch, user_corrected: true });
                  setCorrectingDocId(null);
                  onToast('Saved classification correction!');
                }}
                className="space-y-3"
              >
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-[#8A8C84] mb-1">Background</label>
                    <select
                      name="bg"
                      defaultValue={an.background_type}
                      className="w-full px-2 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.1] text-white"
                    >
                      <option value="transparent">transparent</option>
                      <option value="white">white</option>
                      <option value="dark">dark</option>
                      <option value="colored">colored</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] text-[#8A8C84] mb-1">Visual Style</label>
                    <select
                      name="style"
                      defaultValue={an.visual_style || 'photo_meme'}
                      className="w-full px-2 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.1] text-white"
                    >
                      <option value="photo_meme">photo_meme</option>
                      <option value="anime">anime</option>
                      <option value="manga_bw">manga_bw</option>
                      <option value="illustration">illustration</option>
                      <option value="text_card">text_card</option>
                      <option value="cursed_absurd">cursed_absurd</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 items-center">
                  <div>
                    <label className="block text-[10px] text-[#8A8C84] mb-1">Emotion</label>
                    <select
                      name="emotion"
                      defaultValue={an.emotion || 'neutral'}
                      className="w-full px-2 py-1.5 rounded-lg bg-[#0B0B0D] border border-white/[0.1] text-white"
                    >
                      {['laugh', 'love', 'shock', 'cool', 'angry', 'sad', 'think', 'neutral'].map((em) => (
                        <option key={em} value={em}>{em}</option>
                      ))}
                    </select>
                  </div>
                  <label className="flex items-center gap-2 pt-4 text-white cursor-pointer">
                    <input type="checkbox" name="has_text" defaultChecked={an.has_text} />
                    Has Text
                  </label>
                </div>
                <button
                  type="submit"
                  className="w-full py-2 rounded-xl bg-[#D7FA79] text-[#141512] font-extrabold cursor-pointer"
                >
                  Save Correction
                </button>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
