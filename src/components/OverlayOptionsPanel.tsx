import { useState } from "react";
import { Monitor } from "lucide-react";
import { api, doesTop10AffectScore, formatScore } from "../api/client";
import type { OverlayOptions, RuleConfig, StateEnvelope } from "../types";

interface OverlayOptionsPanelProps {
  overlayOptions: OverlayOptions;
  rules: RuleConfig;
  onUpdate: (env: StateEnvelope) => void;
  onError: (msg: string) => void;
}

export function OverlayOptionsPanel({
  overlayOptions,
  rules,
  onUpdate,
  onError,
}: OverlayOptionsPanelProps) {
  const [saving, setSaving] = useState(false);

  const toggleOption = async (key: keyof OverlayOptions, value: boolean) => {
    if (saving) return;
    const next: OverlayOptions = { ...overlayOptions, [key]: value };
    setSaving(true);
    try {
      const env = await api.updateOverlayOptions(next);
      onUpdate(env);
    } catch (err) {
      onError(err instanceof Error ? err.message : "오버레이 옵션 저장 실패");
    } finally {
      setSaving(false);
    }
  };

  const detailEnabled = overlayOptions.show_detail_stats;
  const top10Active = doesTop10AffectScore(rules);

  const killDesc =
    rules.kill_points !== 1
      ? `팀 누적 킬 수 및 킬 점수(+${formatScore(rules.kill_points)}/킬) 표시`
      : "팀 누적 킬 수 표시";

  const placementDesc = rules.enable_placement_points
    ? "SUPER 등수별 차등 점수(1~8위) 누적 표시"
    : "등수별 차등 점수(SUPER)가 꺼져 있어 오버레이에 표시되지 않습니다.";

  const chickenDesc =
    rules.enable_placement_points && !rules.enable_map_chicken_bonus
      ? rules.chicken_survivor_bonus_enabled
        ? "치킨 횟수 및 1위 순위 점수 · 생존자 보너스 합산 표시"
        : "치킨 횟수 및 1위 순위 점수 표시"
      : rules.chicken_survivor_bonus_enabled
        ? "치킨 횟수 및 치킨 보너스 · 생존자 보너스 합산 표시"
        : "치킨 횟수 및 치킨 보너스 표시";

  const deathDesc = rules.enable_death_penalty
    ? `누적 데스 수 및 감점(-${formatScore(rules.death_penalty_points)}/데스) 표시`
    : "누적 데스 수 표시 (감점 미적용)";

  const top10Desc = !top10Active
    ? "현재 규칙에서 Top 10이 점수에 영향을 주지 않아 오버레이에 표시되지 않습니다."
    : rules.enable_top10_bonus && rules.top10_bonus_points !== 0
      ? `Top 10 횟수 및 가산 점수(+${formatScore(rules.top10_bonus_points)}) 표시`
      : "Top 10 횟수 (데스 페널티 면제) 표시";

  const playerStatsDesc = overlayOptions.show_deaths
    ? "팀원별 누적 킬(K)·데스(D) 기록 및 직전 매치 기록자 표시"
    : "팀원별 누적 킬(K) 표시 ('데스 수' 옵션을 켜면 데스(D)도 함께 표시)";

  return (
    <section className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Monitor className="w-4 h-4 text-sky-400" />
          <h2 className="text-sm font-extrabold text-white">OBS 오버레이 상세 표시 옵션</h2>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={detailEnabled}
            disabled={saving}
            onChange={(e) => void toggleOption("show_detail_stats", e.target.checked)}
          />
          상세 표시 사용
        </label>
      </div>

      <div
        className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 transition-opacity ${
          detailEnabled ? "" : "opacity-50"
        }`}
      >
        <label className="flex items-start gap-2.5 rounded-xl bg-slate-950/70 border border-slate-800 p-3 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={overlayOptions.show_kills}
            disabled={!detailEnabled || saving}
            onChange={(e) => void toggleOption("show_kills", e.target.checked)}
          />
          <div className="min-w-0">
            <div className="text-xs font-bold text-white">킬 수</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{killDesc}</div>
          </div>
        </label>

        <label className="flex items-start gap-2.5 rounded-xl bg-slate-950/70 border border-slate-800 p-3 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={overlayOptions.show_placement_points}
            disabled={!detailEnabled || saving}
            onChange={(e) => void toggleOption("show_placement_points", e.target.checked)}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-indigo-300">순위 점수 (SUPER)</span>
              {!rules.enable_placement_points && (
                <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-400">
                  규칙 미적용 · 자동 숨김
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">{placementDesc}</div>
          </div>
        </label>

        <label className="flex items-start gap-2.5 rounded-xl bg-slate-950/70 border border-slate-800 p-3 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={overlayOptions.show_chickens}
            disabled={!detailEnabled || saving}
            onChange={(e) => void toggleOption("show_chickens", e.target.checked)}
          />
          <div className="min-w-0">
            <div className="text-xs font-bold text-amber-300">치킨 수 / 추가 점수</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{chickenDesc}</div>
          </div>
        </label>

        <label className="flex items-start gap-2.5 rounded-xl bg-slate-950/70 border border-slate-800 p-3 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={overlayOptions.show_deaths}
            disabled={!detailEnabled || saving}
            onChange={(e) => void toggleOption("show_deaths", e.target.checked)}
          />
          <div className="min-w-0">
            <div className="text-xs font-bold text-rose-300">데스 수 / 감점 점수</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{deathDesc}</div>
          </div>
        </label>

        <label className="flex items-start gap-2.5 rounded-xl bg-slate-950/70 border border-slate-800 p-3 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={overlayOptions.show_top10}
            disabled={!detailEnabled || saving}
            onChange={(e) => void toggleOption("show_top10", e.target.checked)}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-emerald-300">Top 10 상세</span>
              {!top10Active && (
                <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-400">
                  점수 미영향 · 자동 숨김
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">{top10Desc}</div>
          </div>
        </label>

        <label className="flex items-start gap-2.5 rounded-xl bg-slate-950/70 border border-slate-800 p-3 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={overlayOptions.show_player_stats}
            disabled={!detailEnabled || saving}
            onChange={(e) => void toggleOption("show_player_stats", e.target.checked)}
          />
          <div className="min-w-0">
            <div className="text-xs font-bold text-sky-300">팀원별 킬/데스</div>
            <div className="text-[11px] text-slate-400 mt-0.5">{playerStatsDesc}</div>
          </div>
        </label>

        <label className="flex items-start gap-2.5 rounded-xl bg-slate-950/70 border border-slate-800 p-3 cursor-pointer">
          <input
            type="checkbox"
            className="mt-0.5"
            checked={overlayOptions.use_custom_player_names ?? true}
            disabled={!detailEnabled || !overlayOptions.show_player_stats || saving}
            onChange={(e) => void toggleOption("use_custom_player_names", e.target.checked)}
          />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-amber-300">팀원 스트리머 표시 이름 사용</span>
              {!overlayOptions.show_player_stats && (
                <span className="px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-[10px] font-semibold text-slate-400">
                  팀원별 기록 꺼짐
                </span>
              )}
            </div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              오버레이에 인게임 닉네임 대신 등록된 스트리머 이름을 표시합니다 (끄면 저장된 이름을 유지한 채 인게임 닉네임으로 전환).
            </div>
          </div>
        </label>
      </div>
    </section>
  );
}
