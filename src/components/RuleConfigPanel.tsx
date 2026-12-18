import { useEffect, useRef, useState } from "react";
import { BookmarkPlus, Download, Save, Sliders, Trash2, Upload } from "lucide-react";
import { api } from "../api/client";
import { chickenBonusMapBySize, defaultChickenBonusMap } from "../engine/maps";
import { parseImportedPresets, serializeCustomPresets } from "../engine/storage";
import type { MapInfo, RuleConfig, RulePreset, ScoringMode, StateEnvelope } from "../types";

interface RuleConfigPanelProps {
  rules: RuleConfig;
  maps: MapInfo[];
  presets: RulePreset[];
  onUpdate: (env: StateEnvelope) => void;
  onPresetsChange: (presets: RulePreset[]) => void;
  onError: (msg: string) => void;
}

const SUPER_PLACEMENT_DEFAULTS: Record<string, number> = {
  "1": 10,
  "2": 6,
  "3": 5,
  "4": 4,
  "5": 3,
  "6": 2,
  "7": 1,
  "8": 1,
};

const PLACEMENT_RANKS = ["1", "2", "3", "4", "5", "6", "7", "8"];

export function RuleConfigPanel({
  rules,
  maps,
  presets,
  onUpdate,
  onPresetsChange,
  onError,
}: RuleConfigPanelProps) {
  const [draft, setDraft] = useState<RuleConfig>(rules);
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [newPresetName, setNewPresetName] = useState("");
  const [saving, setSaving] = useState(false);
  const [presetNotice, setPresetNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setDraft(rules);
  }, [rules]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const showPresetNotice = (msg: string) => {
    setPresetNotice(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setPresetNotice(null);
    }, 2500);
  };

  const applyPreset = async (presetId: string) => {
    setSelectedPresetId(presetId);
    const found = presets.find((p) => p.id === presetId);
    if (!found) return;
    setDraft(found.rules);
    try {
      const next = await api.updateRules(found.rules);
      onUpdate(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : "프리셋 적용 실패");
    }
  };

  const handleSaveRules = async () => {
    setSaving(true);
    try {
      const next = await api.updateRules(draft);
      onUpdate(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : "규칙 저장 실패");
    } finally {
      setSaving(false);
    }
  };

  const handleSavePreset = async () => {
    if (!newPresetName.trim()) {
      onError("저장할 프리셋 이름을 입력하세요.");
      return;
    }
    try {
      const updated = await api.createPreset(newPresetName.trim(), draft);
      onPresetsChange(updated);
      const created = updated[updated.length - 1];
      if (created && !created.builtin) {
        setSelectedPresetId(created.id);
      }
      setNewPresetName("");
      showPresetNotice("브라우저에 저장됨");
    } catch (err) {
      onError(err instanceof Error ? err.message : "프리셋 저장 실패");
    }
  };

  const handleDeletePreset = async () => {
    const found = presets.find((p) => p.id === selectedPresetId);
    if (!found || found.builtin) return;
    try {
      const updated = await api.deletePreset(found.id);
      onPresetsChange(updated);
      setSelectedPresetId("");
      showPresetNotice("프리셋 삭제됨");
    } catch (err) {
      onError(err instanceof Error ? err.message : "프리셋 삭제 실패");
    }
  };

  const handleExportPresets = () => {
    const json = serializeCustomPresets(presets);
    const blob = new Blob([json], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "presets.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showPresetNotice("presets.json 내보내기 완료");
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const importedCount = parseImportedPresets(text).length;
      const updated = await api.importPresets(text);
      onPresetsChange(updated);
      showPresetNotice(`${importedCount}개 프리셋 불러옴`);
    } catch (err) {
      onError(err instanceof Error ? err.message : "프리셋 파일 불러오기 실패");
    }
  };

  const setScoringMode = (mode: ScoringMode) => {
    if (mode === "super") {
      setDraft({
        ...draft,
        kill_points: draft.kill_points || 1,
        scoring_mode: "super",
        enable_placement_points: true,
        placement_points_by_rank: { ...SUPER_PLACEMENT_DEFAULTS },
        enable_map_chicken_bonus: false,
        enable_top10_bonus: false,
        enable_death_penalty: false,
        chicken_survivor_bonus_enabled: false,
      });
    } else if (mode === "top10_bonus") {
      setDraft({
        ...draft,
        scoring_mode: mode,
        enable_placement_points: false,
        enable_map_chicken_bonus: true,
        chicken_bonus_by_map: defaultChickenBonusMap(),
        default_chicken_bonus: 6,
        enable_top10_bonus: true,
        top10_bonus_points: draft.top10_bonus_points || 3,
        enable_death_penalty: false,
      });
    } else if (mode === "death_penalty_top10_exempt") {
      setDraft({
        ...draft,
        scoring_mode: mode,
        enable_placement_points: false,
        enable_map_chicken_bonus: true,
        chicken_bonus_by_map: chickenBonusMapBySize(8, 5),
        default_chicken_bonus: 5,
        enable_top10_bonus: false,
        enable_death_penalty: true,
        death_penalty_points: draft.death_penalty_points || 3,
        top10_exempts_death_penalty: true,
      });
    } else {
      setDraft({ ...draft, scoring_mode: "custom" });
    }
  };

  const selectedPreset = presets.find((p) => p.id === selectedPresetId);
  const customCount = presets.filter((p) => !p.builtin).length;

  return (
    <section className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Sliders className="w-4 h-4 text-amber-400" />
          <h2 className="text-sm font-extrabold text-white">채점 규칙</h2>
          <span className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-300">
            브라우저 저장소 · 사용자 프리셋 {customCount}개
          </span>
          {presetNotice && (
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/40 text-[10px] font-bold text-emerald-300">
              {presetNotice}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedPresetId}
            onChange={(e) => void applyPreset(e.target.value)}
            className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
          >
            <option value="">-- 프리셋 불러오기 --</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                {p.builtin ? "[기본] " : "[사용자] "}
                {p.name}
              </option>
            ))}
          </select>

          {selectedPreset && !selectedPreset.builtin && (
            <button
              type="button"
              onClick={handleDeletePreset}
              className="p-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-900 text-rose-300 border border-rose-700/50"
              title="선택한 사용자 프리셋 삭제"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            disabled={customCount === 0}
            onClick={handleExportPresets}
            title="사용자 프리셋을 presets.json 파일로 내보내기"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200 disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5 text-sky-400" />
            내보내기
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            title="presets.json 파일에서 프리셋 불러오기"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200"
          >
            <Upload className="w-3.5 h-3.5 text-amber-400" />
            불러오기
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={(e) => void handleImportFile(e)}
            className="hidden"
          />
        </div>
      </div>

      {/* Core Rule Options */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-3">
          <div className="text-xs font-bold text-slate-200">1. 기본 킬 & 순위 보상 모드</div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">팀원 1킬당 점수 (+K)</label>
            <input
              type="number"
              step="0.5"
              value={draft.kill_points}
              onChange={(e) => setDraft({ ...draft, kill_points: Number(e.target.value) })}
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] text-slate-400">채점 방식 프리셋</label>
            <select
              value={draft.scoring_mode}
              onChange={(e) => setScoringMode(e.target.value as ScoringMode)}
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
            >
              <option value="super">SUPER 룰 (등수별 차등 점수 + 킬 점수)</option>
              <option value="top10_bonus">맵별 치킨 + Top 10 가산</option>
              <option value="death_penalty_top10_exempt">데스 페널티 + Top 10 면제</option>
              <option value="custom">사용자 지정</option>
            </select>
          </div>

          <div className="rounded-lg bg-slate-900/70 border border-slate-800 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-300">
                <input
                  type="checkbox"
                  checked={draft.enable_placement_points}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      enable_placement_points: e.target.checked,
                      scoring_mode: "custom",
                    })
                  }
                />
                SUPER 등수별 차등 점수 (1~8위)
              </label>
              <button
                type="button"
                onClick={() =>
                  setDraft({
                    ...draft,
                    enable_placement_points: true,
                    placement_points_by_rank: { ...SUPER_PLACEMENT_DEFAULTS },
                  })
                }
                className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-slate-300"
              >
                SUPER 기본값
              </button>
            </div>
            <div
              className={`grid grid-cols-4 gap-1.5 ${
                draft.enable_placement_points ? "" : "opacity-45"
              }`}
            >
              {PLACEMENT_RANKS.map((rankKey) => (
                <div
                  key={rankKey}
                  className="flex items-center justify-between gap-1 rounded bg-slate-950 border border-slate-800 px-1.5 py-1"
                >
                  <span className="text-[10px] font-bold text-slate-400">{rankKey}위</span>
                  <input
                    type="number"
                    step="0.5"
                    disabled={!draft.enable_placement_points}
                    value={draft.placement_points_by_rank[rankKey] ?? 0}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        scoring_mode: "custom",
                        placement_points_by_rank: {
                          ...draft.placement_points_by_rank,
                          [rankKey]: Number(e.target.value),
                        },
                      })
                    }
                    className="w-10 bg-transparent text-right text-[11px] font-bold text-indigo-200 focus:outline-none disabled:opacity-50"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 mb-1">
                <input
                  type="checkbox"
                  checked={draft.enable_top10_bonus}
                  onChange={(e) =>
                    setDraft({ ...draft, enable_top10_bonus: e.target.checked, scoring_mode: "custom" })
                  }
                />
                Top10 가산 (+T)
              </label>
              <input
                type="number"
                step="0.5"
                disabled={!draft.enable_top10_bonus}
                value={draft.top10_bonus_points}
                onChange={(e) => setDraft({ ...draft, top10_bonus_points: Number(e.target.value) })}
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1 text-xs text-white disabled:opacity-40"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-300 mb-1">
                <input
                  type="checkbox"
                  checked={draft.enable_death_penalty}
                  onChange={(e) =>
                    setDraft({ ...draft, enable_death_penalty: e.target.checked, scoring_mode: "custom" })
                  }
                />
                데스 감점 (-D)
              </label>
              <input
                type="number"
                step="0.5"
                disabled={!draft.enable_death_penalty}
                value={draft.death_penalty_points}
                onChange={(e) => setDraft({ ...draft, death_penalty_points: Number(e.target.value) })}
                className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2 py-1 text-xs text-white disabled:opacity-40"
              />
            </div>
          </div>

          {draft.enable_death_penalty && (
            <label className="flex items-center gap-2 text-[11px] text-amber-200">
              <input
                type="checkbox"
                checked={draft.top10_exempts_death_penalty}
                onChange={(e) =>
                  setDraft({ ...draft, top10_exempts_death_penalty: e.target.checked })
                }
              />
              최종 순위 Top 10 달성 시 데스 페널티 전원 면제
            </label>
          )}
        </div>

        {/* Survivor, Bot Kills & Kill Log Options */}
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-3">
          <div className="text-xs font-bold text-slate-200">2. 봇 킬 · 생존자 · 킬로그</div>

          <div className="rounded-lg bg-slate-900/70 border border-slate-800 p-2.5 space-y-2.5">
            <div className="text-[11px] font-bold text-amber-300">봇 킬 제한 및 점수 차등</div>

            <div className="space-y-1.5">
              <label className="flex items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.enable_bot_kill_cap}
                  onChange={(e) =>
                    setDraft({ ...draft, enable_bot_kill_cap: e.target.checked })
                  }
                />
                <span>봇 킬 상한 제한 (판당 최대 N킬 인정)</span>
              </label>
              <div className="flex items-center justify-between gap-2 pl-5">
                <span className="text-[10px] text-slate-400">0 입력 시 봇 킬 제외</span>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step={1}
                  disabled={!draft.enable_bot_kill_cap}
                  value={draft.max_bot_kills_per_match}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      max_bot_kills_per_match: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    })
                  }
                  className="w-20 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-right text-xs text-white disabled:opacity-40"
                />
              </div>
            </div>

            <div className="space-y-1.5 pt-1 border-t border-slate-800/80">
              <label className="flex items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={draft.enable_bot_kill_custom_points}
                  onChange={(e) =>
                    setDraft({ ...draft, enable_bot_kill_custom_points: e.target.checked })
                  }
                />
                <span>봇 킬 점수 차등 적용</span>
              </label>
              <div className="flex items-center justify-between gap-2 pl-5">
                <span className="text-[10px] text-slate-400">봇 1킬당 점수</span>
                <input
                  type="number"
                  step="0.5"
                  disabled={!draft.enable_bot_kill_custom_points}
                  value={draft.bot_kill_points}
                  onChange={(e) =>
                    setDraft({ ...draft, bot_kill_points: Number(e.target.value) })
                  }
                  className="w-20 rounded-lg bg-slate-950 border border-slate-700 px-2 py-1 text-right text-xs text-white disabled:opacity-40"
                />
              </div>
            </div>
          </div>

          <label className="flex items-start gap-2 text-xs text-slate-200">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={draft.chicken_survivor_bonus_enabled}
              onChange={(e) =>
                setDraft({ ...draft, chicken_survivor_bonus_enabled: e.target.checked })
              }
            />
            <span>
              <strong>치킨 생존자 보너스</strong>
            </span>
          </label>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">생존자 1명당 점수</label>
            <input
              type="number"
              step="0.5"
              disabled={!draft.chicken_survivor_bonus_enabled}
              value={draft.chicken_survivor_bonus_per_player}
              onChange={(e) =>
                setDraft({ ...draft, chicken_survivor_bonus_per_player: Number(e.target.value) })
              }
              className="w-full rounded-lg bg-slate-900 border border-slate-700 px-2.5 py-1.5 text-xs text-white disabled:opacity-40"
            />
          </div>

          <label className="flex items-start gap-2 text-xs text-slate-300 pt-1">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={draft.always_fetch_enemy_killers}
              onChange={(e) =>
                setDraft({ ...draft, always_fetch_enemy_killers: e.target.checked })
              }
            />
            <span>모든 매치에서 적 킬로그(가해자 닉네임) 자동 추출</span>
          </label>
        </div>

        {/* Per-map Chicken Bonus Table */}
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-200">3. 맵별 치킨(#1) 보너스 점수</div>
            <label className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-300 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.enable_map_chicken_bonus}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    enable_map_chicken_bonus: e.target.checked,
                    scoring_mode: "custom",
                  })
                }
              />
              맵별 치킨 보너스 사용
            </label>
          </div>
          {!draft.enable_map_chicken_bonus && draft.enable_placement_points && (
            <div className="text-[10px] text-indigo-300/90">
              SUPER 룰에서는 1위 순위 점수(+{draft.placement_points_by_rank["1"] ?? 10})가 적용됩니다.
            </div>
          )}
          <div
            className={`grid grid-cols-2 gap-1.5 max-h-52 overflow-y-auto pr-1 ${
              draft.enable_map_chicken_bonus ? "" : "opacity-45"
            }`}
          >
            {maps.map((m) => (
              <div
                key={m.code}
                className="flex items-center justify-between gap-1.5 rounded-lg bg-slate-900 border border-slate-800 px-2 py-1"
              >
                <span className="text-[11px] text-slate-200 truncate">
                  {m.label}
                  <span className="text-[9px] text-slate-500 ml-1">
                    {m.size === "large" ? "대" : "소"}
                  </span>
                </span>
                <input
                  type="number"
                  step="1"
                  disabled={!draft.enable_map_chicken_bonus}
                  value={draft.chicken_bonus_by_map[m.code] ?? draft.default_chicken_bonus}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      chicken_bonus_by_map: {
                        ...draft.chicken_bonus_by_map,
                        [m.code]: Number(e.target.value),
                      },
                    })
                  }
                  className="w-14 rounded bg-slate-950 border border-slate-700 px-1.5 py-0.5 text-right text-xs text-amber-300 font-bold disabled:opacity-50"
                />
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Save Rules & Save As Preset */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newPresetName}
            onChange={(e) => setNewPresetName(e.target.value)}
            placeholder="새 프리셋 이름..."
            className="rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
          />
          <button
            type="button"
            onClick={handleSavePreset}
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200"
          >
            <BookmarkPlus className="w-3.5 h-3.5 text-sky-400" />
            프리셋 저장
          </button>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={handleSaveRules}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black disabled:opacity-50"
        >
          <Save className="w-3.5 h-3.5" />
          {saving ? "적용 중..." : "채점 규칙 저장"}
        </button>
      </div>
    </section>
  );
}
