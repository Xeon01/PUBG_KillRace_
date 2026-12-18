import { Ban, CheckCircle, Download, EyeOff, RotateCcw, Skull, Unlock } from "lucide-react";
import { api, formatScore, getEffectivePlayerName, getEffectiveTeamName } from "../api/client";
import type { IgnoredMatchLog, MatchRecord, StateEnvelope, TeamState } from "../types";

interface MatchHistoryListProps {
  matches: MatchRecord[];
  ignoredMatches: IgnoredMatchLog[];
  teams: Record<"A" | "B", TeamState>;
  onUpdate: (env: StateEnvelope) => void;
  onError: (msg: string) => void;
}

export function MatchHistoryList({
  matches,
  ignoredMatches,
  teams,
  onUpdate,
  onError,
}: MatchHistoryListProps) {
  const ordered = [...matches].reverse();

  const runMatchAction = async (fn: () => Promise<StateEnvelope>) => {
    try {
      const next = await fn();
      onUpdate(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : "매치 작업 실패");
    }
  };

  return (
    <section className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-extrabold text-white">매치 히스토리 및 방송 사고 방어 제어</h2>
        <span className="text-xs text-slate-400">총 {matches.length}건 기록됨</span>
      </div>

      {ordered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 py-8 text-center text-xs text-slate-500">
          아직 감지되거나 입력된 매치가 없습니다. 킬내기를 시작하면 팀장 매치가 자동 정산됩니다.
        </div>
      ) : (
        <div className="space-y-2.5">
          {ordered.map((m) => {
            const teamName = getEffectiveTeamName(teams[m.team_id]);
            const isVoid = m.status === "VOID_CHEATER";
            const isExcluded = m.status === "EXCLUDED";
            const isValid = m.status === "VALID";

            return (
              <div
                key={m.record_id}
                className={`rounded-xl border p-3.5 transition-colors ${
                  isVoid
                    ? "bg-rose-950/30 border-rose-700/60"
                    : isExcluded
                      ? "bg-slate-950/50 border-slate-800 opacity-70"
                      : "bg-slate-950/80 border-slate-800"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-black ${
                          m.team_id === "A"
                            ? "bg-sky-500/20 text-sky-300"
                            : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {teamName}
                      </span>
                      <span className="text-sm font-extrabold text-white">
                        {m.map_label} · #{m.rank}
                      </span>
                      {m.rank === 1 && (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">
                          치킨
                        </span>
                      )}
                      {m.locked_roster_on_this_match && (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-semibold">
                          로스터 최초 고정
                        </span>
                      )}
                      {m.is_manual && (
                        <span className="px-1.5 py-0.5 rounded bg-purple-500/20 text-purple-300 text-[10px] font-semibold">
                          수동 입력
                        </span>
                      )}
                      {isVoid && (
                        <span className="px-2 py-0.5 rounded bg-rose-500 text-white text-[10px] font-black">
                          핵 사망 무효
                        </span>
                      )}
                      {isExcluded && (
                        <span className="px-2 py-0.5 rounded bg-slate-700 text-slate-200 text-[10px] font-bold">
                          제외됨
                        </span>
                      )}
                    </div>

                    <div className="text-xs text-slate-300">
                      시작 시각: {new Date(m.created_at).toLocaleString("ko-KR", { hour12: false })}
                      {" · "}
                      <span className="text-slate-400">
                        {m.breakdown.kills}킬
                        {(m.breakdown.bot_kills ?? 0) > 0 &&
                          ((m.breakdown.counted_bot_kills ?? m.breakdown.bot_kills ?? 0) !==
                          (m.breakdown.bot_kills ?? 0)
                            ? ` (봇 ${m.breakdown.counted_bot_kills ?? 0}/${m.breakdown.bot_kills} 인정)`
                            : ` (봇 ${m.breakdown.bot_kills})`)}{" "}
                        (+{formatScore(m.breakdown.kill_score)})
                        {m.breakdown.placement_points > 0 &&
                          ` · 순위(+${formatScore(m.breakdown.placement_points)})`}
                        {m.breakdown.chicken_bonus > 0 && ` · 치킨(+${formatScore(m.breakdown.chicken_bonus)})`}
                        {m.breakdown.top10_bonus > 0 && ` · Top10(+${formatScore(m.breakdown.top10_bonus)})`}
                        {m.breakdown.survivor_bonus > 0 &&
                          ` · 생존${m.breakdown.survivors_count}(+${formatScore(m.breakdown.survivor_bonus)})`}
                        {m.breakdown.death_penalty > 0 &&
                          ` · 데스${m.breakdown.deaths}(-${formatScore(m.breakdown.death_penalty)})`}
                        {m.breakdown.death_penalty_exempted &&
                          m.breakdown.deaths > 0 &&
                          ` · 데스${m.breakdown.deaths}(Top10 면제)`}
                      </span>
                    </div>

                    {m.player_stats && m.player_stats.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px]">
                        {m.player_stats.map((p) => {
                          const displayName = getEffectivePlayerName(teams[m.team_id], p, true);
                          return (
                            <span
                              key={p.account_id}
                              className="px-2 py-0.5 rounded bg-slate-900 border border-slate-800 text-slate-200 tabular-nums"
                            >
                              {displayName}
                              {displayName !== p.name && (
                                <span className="text-slate-500 ml-0.5">({p.name})</span>
                              )}{" "}
                              <span className="font-bold text-sky-300">{p.kills}K</span>
                              {(m.telemetry_used || p.deaths > 0) && (
                                <span className="font-bold text-rose-300">/{p.deaths}D</span>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    )}

                    {/* Enemy killers */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
                      <span className="inline-flex items-center gap-1 text-slate-400 font-semibold">
                        <Skull className="w-3.5 h-3.5 text-rose-400" />
                        팀원 처치 적:
                      </span>
                      {m.enemy_killers.length > 0 ? (
                        m.enemy_killers.map((k) => (
                          <span
                            key={k}
                            className="px-1.5 py-0.5 rounded bg-rose-950/70 border border-rose-800/60 text-rose-200 font-mono"
                          >
                            {k}
                          </span>
                        ))
                      ) : (
                        <span className="text-slate-500">
                          {m.telemetry_used ? "처치 적 없음" : "미조회"}
                        </span>
                      )}
                      {!m.telemetry_used && m.telemetry_url && (
                        <button
                          type="button"
                          onClick={() => runMatchAction(() => api.fetchMatchKillers(m.record_id))}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] text-sky-300 font-semibold"
                        >
                          <Download className="w-3 h-3" />
                          적 킬로그 조회
                        </button>
                      )}
                    </div>

                    {m.note && <div className="text-[11px] text-amber-300/90">메모: {m.note}</div>}
                  </div>

                  {/* Right side score & buttons */}
                  <div className="flex flex-col items-end gap-2">
                    <div
                      className={`text-xl font-black tabular-nums ${
                        isValid ? "text-amber-300" : "text-slate-500 line-through"
                      }`}
                    >
                      {m.breakdown.total_score >= 0 ? "+" : ""}
                      {formatScore(m.breakdown.total_score)}점
                    </div>

                    <div className="flex flex-wrap justify-end gap-1.5">
                      {!isVoid && (
                        <button
                          type="button"
                          onClick={() => runMatchAction(() => api.voidCheaterMatch(m.record_id))}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-950/80 hover:bg-rose-800 border border-rose-700/70 text-[11px] font-bold text-rose-200"
                        >
                          <Ban className="w-3 h-3" />
                          🚫 핵 사망 무효
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => runMatchAction(() => api.toggleExcludeMatch(m.record_id))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-slate-200"
                      >
                        {isValid ? (
                          <>
                            <EyeOff className="w-3 h-3" />
                            제외
                          </>
                        ) : (
                          <>
                            <RotateCcw className="w-3 h-3 text-emerald-400" />
                            복구
                          </>
                        )}
                      </button>

                      {m.locked_roster_on_this_match && (
                        <button
                          type="button"
                          onClick={() =>
                            runMatchAction(() => api.excludeAndUnlockMatch(m.record_id))
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[11px] font-bold text-amber-200"
                        >
                          <Unlock className="w-3 h-3" />
                          매치 제외 및 로스터 고정 해제
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Ignored Matches Log */}
      {ignoredMatches.length > 0 && (
        <div className="pt-3 border-t border-slate-800/80">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-400 mb-2">
            <CheckCircle className="w-3.5 h-3.5 text-slate-500" />
            자동 필터링(무시)된 매치 로그 (솔로/타 로스터/시간 초과)
          </div>
          <div className="max-h-36 overflow-y-auto space-y-1 text-[11px] text-slate-400">
            {ignoredMatches.slice(0, 10).map((ig, idx) => (
              <div
                key={`${ig.match_id}-${idx}`}
                className="flex items-center justify-between gap-2 rounded bg-slate-950/60 px-2.5 py-1"
              >
                <span>
                  [{ig.team_id}팀] <code className="text-slate-300">{ig.match_id.slice(0, 12)}...</code> —{" "}
                  <span className="text-amber-300">{ig.reason}</span>
                </span>
                <span className="text-slate-500">
                  {new Date(ig.detected_at).toLocaleTimeString("ko-KR", { hour12: false })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
