import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Lock, Plus, PlusCircle, Save, Unlock, UserCheck, X } from "lucide-react";
import { api, formatScore, getEffectiveTeamName } from "../api/client";
import type { StateEnvelope, TeamId, TeamState } from "../types";

interface TeamConfigCardProps {
  team: TeamState;
  onUpdate: (env: StateEnvelope) => void;
  onOpenManualModal: (teamId: TeamId) => void;
  onError: (msg: string) => void;
}

function normalizeAliasesForCompare(map: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!map) return out;
  for (const [k, v] of Object.entries(map)) {
    const key = k.trim();
    const val = v.trim();
    if (key && val) out[key] = val;
  }
  return out;
}

function findDraftAlias(
  aliases: Record<string, string>,
  accountId: string,
  name: string,
): string {
  if (name in aliases) return aliases[name];
  if (accountId && accountId in aliases) return aliases[accountId];
  const lowered = name.trim().toLowerCase();
  if (lowered) {
    for (const [k, v] of Object.entries(aliases)) {
      if (k.trim().toLowerCase() === lowered) return v;
    }
  }
  return "";
}

function withUpdatedAlias(
  aliases: Record<string, string>,
  accountId: string,
  canonicalName: string,
  nextValue: string,
): Record<string, string> {
  const next: Record<string, string> = {};
  const lowered = canonicalName.trim().toLowerCase();
  for (const [k, v] of Object.entries(aliases)) {
    const trimmedKey = k.trim();
    if (!trimmedKey) continue;
    if (accountId && trimmedKey === accountId) continue;
    if (lowered && trimmedKey.toLowerCase() === lowered) continue;
    next[k] = v;
  }
  if (nextValue.trim() !== "") {
    next[canonicalName] = nextValue;
  }
  return next;
}

export function TeamConfigCard({
  team,
  onUpdate,
  onOpenManualModal,
  onError,
}: TeamConfigCardProps) {
  const [captainName, setCaptainName] = useState(team.captain_name);
  const [displayName, setDisplayName] = useState(team.display_name);
  const [playerAliases, setPlayerAliases] = useState<Record<string, string>>(
    () => team.player_display_names ?? {},
  );
  const [newIngameName, setNewIngameName] = useState("");
  const [newStreamerName, setNewStreamerName] = useState("");
  const [saving, setSaving] = useState(false);
  const [savingAliases, setSavingAliases] = useState(false);
  const [togglingRosterLock, setTogglingRosterLock] = useState(false);

  const rosterLockEnabled = team.roster_lock_enabled ?? true;

  const serverAliasesJson = JSON.stringify(team.player_display_names ?? {});

  useEffect(() => {
    setCaptainName(team.captain_name);
    setDisplayName(team.display_name);
  }, [team.captain_name, team.display_name]);

  useEffect(() => {
    setPlayerAliases(team.player_display_names ?? {});
  }, [serverAliasesJson]);

  const aliasesDirty = useMemo(() => {
    const draftNorm = normalizeAliasesForCompare(playerAliases);
    const serverNorm = normalizeAliasesForCompare(team.player_display_names);
    const draftKeys = Object.keys(draftNorm).sort();
    const serverKeys = Object.keys(serverNorm).sort();
    if (draftKeys.length !== serverKeys.length) return true;
    return draftKeys.some((k, idx) => k !== serverKeys[idx] || draftNorm[k] !== serverNorm[k]);
  }, [playerAliases, team.player_display_names]);

  const accentBorder = team.team_id === "A" ? "border-sky-500/40" : "border-rose-500/40";
  const accentText = team.team_id === "A" ? "text-sky-400" : "text-rose-400";
  const accentBadge =
    team.team_id === "A"
      ? "bg-sky-500/15 text-sky-300 border-sky-500/40"
      : "bg-rose-500/15 text-rose-300 border-rose-500/40";

  const handleSaveTeam = async () => {
    setSaving(true);
    try {
      const next = await api.updateTeam(team.team_id, {
        captain_name: captainName,
        display_name: displayName,
        player_display_names: playerAliases,
      });
      onUpdate(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : "팀 정보 저장 실패");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAliases = async (overrideAliases?: Record<string, string>) => {
    setSavingAliases(true);
    try {
      const next = await api.updateTeam(team.team_id, {
        player_display_names: overrideAliases ?? playerAliases,
      });
      onUpdate(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : "표시 이름 저장 실패");
    } finally {
      setSavingAliases(false);
    }
  };

  const handleAddPreAlias = async () => {
    const ingame = newIngameName.trim();
    const streamer = newStreamerName.trim();
    if (!ingame || !streamer) return;
    const nextAliases = withUpdatedAlias(playerAliases, "", ingame, streamer);
    setPlayerAliases(nextAliases);
    setNewIngameName("");
    setNewStreamerName("");
    await handleSaveAliases(nextAliases);
  };

  const handleRemoveAliasKey = async (keyToRemove: string) => {
    const nextAliases = withUpdatedAlias(playerAliases, "", keyToRemove, "");
    setPlayerAliases(nextAliases);
    await handleSaveAliases(nextAliases);
  };

  const handleQuickAdjust = async (delta: number) => {
    try {
      const next = await api.adjustScore(team.team_id, delta, `빠른 보정 (${delta > 0 ? "+" : ""}${delta})`);
      onUpdate(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : "점수 보정 실패");
    }
  };

  const handleUnlockRoster = async () => {
    try {
      const next = await api.unlockRoster(team.team_id);
      onUpdate(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : "로스터 고정 해제 실패");
    }
  };

  const handleToggleRosterLock = async () => {
    setTogglingRosterLock(true);
    try {
      const next = await api.updateTeam(team.team_id, {
        roster_lock_enabled: !rosterLockEnabled,
      });
      onUpdate(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : "로스터 고정 설정 변경 실패");
    } finally {
      setTogglingRosterLock(false);
    }
  };

  const lockedMembers = team.locked_roster ?? [];
  const detectedPlayers = team.player_stats ?? [];
  const extraLockedAliases = useMemo(() => {
    if (!team.roster_locked || lockedMembers.length === 0) return [];
    const rosterIds = new Set(lockedMembers.map((m) => m.account_id));
    const rosterLowers = new Set(lockedMembers.map((m) => m.name.trim().toLowerCase()));
    return Object.entries(playerAliases).filter(([k, v]) => {
      const trimmedKey = k.trim();
      if (!trimmedKey || !v.trim()) return false;
      if (rosterIds.has(trimmedKey)) return false;
      if (rosterLowers.has(trimmedKey.toLowerCase())) return false;
      return true;
    });
  }, [team.roster_locked, lockedMembers, playerAliases]);

  const captainInDetected = useMemo(() => {
    const capLower = captainName.trim().toLowerCase();
    return detectedPlayers.some(
      (p) =>
        (team.captain_account_id && p.account_id === team.captain_account_id) ||
        (capLower !== "" && p.name.trim().toLowerCase() === capLower),
    );
  }, [detectedPlayers, captainName, team.captain_account_id]);

  const preRegisteredEntries = useMemo(() => {
    const capLower = captainName.trim().toLowerCase();
    const detectedIds = new Set(detectedPlayers.map((p) => p.account_id).filter(Boolean));
    const detectedLowers = new Set(detectedPlayers.map((p) => p.name.trim().toLowerCase()));
    return Object.entries(playerAliases).filter(([k, v]) => {
      const trimmedKey = k.trim();
      if (!trimmedKey || !v.trim()) return false;
      if (capLower && trimmedKey.toLowerCase() === capLower) return false;
      if (detectedIds.has(trimmedKey)) return false;
      if (detectedLowers.has(trimmedKey.toLowerCase())) return false;
      return true;
    });
  }, [playerAliases, captainName, detectedPlayers]);

  return (
    <div className={`rounded-2xl bg-slate-900/80 border ${accentBorder} p-4 space-y-4`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <span className={`inline-block px-2 py-0.5 rounded border text-[11px] font-bold ${accentBadge}`}>
            TEAM {team.team_id}
          </span>
          <h3 className="mt-1 text-lg font-black text-white">{getEffectiveTeamName(team)}</h3>
          <p className="text-xs text-slate-400">
            유효 {team.valid_match_count}전 · 총 {team.total_kills}킬
            {team.manual_score_adjustment !== 0 && (
              <span className="ml-2 text-amber-300">
                (수동 보정 {team.manual_score_adjustment > 0 ? "+" : ""}
                {formatScore(team.manual_score_adjustment)})
              </span>
            )}
          </p>
        </div>

        <div className="text-right">
          <div className={`text-3xl font-black tabular-nums ${accentText}`}>
            {formatScore(team.total_score)}점
          </div>
          <div className="mt-1 flex items-center justify-end gap-1">
            <button
              type="button"
              onClick={() => handleQuickAdjust(-1)}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
            >
              -1
            </button>
            <button
              type="button"
              onClick={() => handleQuickAdjust(1)}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200"
            >
              +1
            </button>
            <button
              type="button"
              onClick={() => onOpenManualModal(team.team_id)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-amber-300"
            >
              <PlusCircle className="w-3 h-3" />
              수동 입력
            </button>
          </div>
        </div>
      </div>

      {/* Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <div className="flex items-center justify-between mb-1">
            <label className="text-[11px] font-semibold text-slate-300">
              트래킹 팀장 닉네임 (필수)
            </label>
            {team.captain_verified ? (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400">
                <CheckCircle2 className="w-3 h-3" />
                계정 확인됨
              </span>
            ) : (
              <span className="text-[10px] text-slate-500">미검증</span>
            )}
          </div>
          <input
            type="text"
            value={captainName}
            onChange={(e) => setCaptainName(e.target.value)}
            placeholder="인게임 닉네임 (대소문자 구분)"
            className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-amber-400"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-300 mb-1">
            팀명
          </label>
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder={`${team.team_id}팀 (미입력 시 팀장 닉네임)`}
            className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-1.5 text-xs text-white focus:outline-none focus:border-amber-400"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={handleSaveTeam}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-white disabled:opacity-50"
        >
          <UserCheck className="w-3.5 h-3.5 text-amber-400" />
          팀 정보 저장
        </button>

        <div className="flex flex-wrap items-center justify-end gap-1.5">
          <button
            type="button"
            disabled={togglingRosterLock}
            onClick={() => void handleToggleRosterLock()}
            title={
              rosterLockEnabled
                ? "클릭하여 팀원 로스터 고정을 끕니다"
                : "클릭하여 팀원 로스터 고정을 켭니다"
            }
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition-colors disabled:opacity-50 ${
              rosterLockEnabled
                ? "bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-200"
                : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300"
            }`}
          >
            {rosterLockEnabled ? (
              <>
                <Lock className="w-3.5 h-3.5" />
                로스터 고정 ON
              </>
            ) : (
              <>
                <Unlock className="w-3.5 h-3.5" />
                로스터 고정 OFF
              </>
            )}
          </button>

          {rosterLockEnabled && team.roster_locked && (
            <button
              type="button"
              onClick={handleUnlockRoster}
              title="현재 고정된 팀원을 해제하고 다음 매치 팀원으로 다시 고정"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-[11px] font-bold text-amber-200"
            >
              <Unlock className="w-3.5 h-3.5" />
              재고정
            </button>
          )}
        </div>
      </div>

      {/* Locked Roster Display & Per-Player Display Name Editor */}
      {team.roster_locked && lockedMembers.length > 0 ? (
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-300">
              <Lock className="w-3 h-3" />
              고정된 팀 로스터 ({lockedMembers.length}인) · 표시 닉네임
            </div>
            <button
              type="button"
              disabled={savingAliases}
              onClick={() => void handleSaveAliases()}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors disabled:opacity-50 ${
                aliasesDirty
                  ? "bg-amber-400 hover:bg-amber-300 text-slate-950"
                  : "bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
              }`}
            >
              <Save className="w-3 h-3" />
              표시 이름 저장
            </button>
          </div>

          <div className="space-y-1.5">
            {lockedMembers.map((m) => {
              const ps = (team.player_stats ?? []).find((p) => p.account_id === m.account_id);
              const isCaptain =
                (team.captain_account_id && m.account_id === team.captain_account_id) ||
                (team.captain_name.trim() &&
                  m.name.trim().toLowerCase() === team.captain_name.trim().toLowerCase());
              const aliasVal = findDraftAlias(playerAliases, m.account_id, m.name);

              return (
                <div
                  key={m.account_id}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-center gap-2 rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-1.5"
                >
                  <div className="flex items-center justify-between gap-1.5 min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="truncate text-xs font-semibold text-slate-200">{m.name}</span>
                      {isCaptain && (
                        <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[9px] font-bold text-amber-300">
                          팀장
                        </span>
                      )}
                    </div>
                    {ps && (
                      <span className="shrink-0 text-[11px] font-bold tabular-nums">
                        <span className="text-sky-300">{ps.kills}K</span>
                        {ps.deaths > 0 && <span className="text-rose-300">/{ps.deaths}D</span>}
                      </span>
                    )}
                  </div>

                  <div className="relative flex items-center">
                    <input
                      type="text"
                      value={aliasVal}
                      onChange={(e) =>
                        setPlayerAliases((prev) =>
                          withUpdatedAlias(prev, m.account_id, m.name, e.target.value),
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void handleSaveAliases();
                        }
                      }}
                      placeholder="스트리머 닉네임 (선택)"
                      className="w-full rounded-md bg-slate-950 border border-slate-700 pl-2.5 pr-6 py-1 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                    />
                    {aliasVal && (
                      <button
                        type="button"
                        title="표시 이름 지우기"
                        onClick={() => {
                          const next = withUpdatedAlias(playerAliases, m.account_id, m.name, "");
                          setPlayerAliases(next);
                          void handleSaveAliases(next);
                        }}
                        className="absolute right-1.5 text-slate-400 hover:text-rose-300"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {extraLockedAliases.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px]">
              <span className="text-slate-500">기타 등록:</span>
              {extraLockedAliases.map(([k, v]) => (
                <span
                  key={k}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-300"
                >
                  {k} → <strong className="text-amber-300">{v}</strong>
                  <button
                    type="button"
                    onClick={() => void handleRemoveAliasKey(k)}
                    className="text-slate-400 hover:text-rose-300"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-bold text-slate-300">
                {detectedPlayers.length > 0
                  ? `감지된 팀원 (${detectedPlayers.length}인) · 표시 닉네임`
                  : "팀원 표시 닉네임 변경"}
              </div>
              <div className="text-[10px] text-slate-400">
                {rosterLockEnabled
                  ? "첫 매치 감지 시 팀원 자동 고정"
                  : "로스터 고정 OFF · 팀원이 바뀌어도 팀장 매치 자동 정산"}
              </div>
            </div>
            {(aliasesDirty ||
              captainName.trim() ||
              detectedPlayers.length > 0 ||
              preRegisteredEntries.length > 0) && (
              <button
                type="button"
                disabled={savingAliases}
                onClick={() => void handleSaveAliases()}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors disabled:opacity-50 ${
                  aliasesDirty
                    ? "bg-amber-400 hover:bg-amber-300 text-slate-950"
                    : "bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200"
                }`}
              >
                <Save className="w-3 h-3" />
                표시 이름 저장
              </button>
            )}
          </div>

          {detectedPlayers.length > 0 && (
            <div className="space-y-1.5">
              {detectedPlayers.map((p) => {
                const isCaptain =
                  (team.captain_account_id && p.account_id === team.captain_account_id) ||
                  (captainName.trim() !== "" &&
                    p.name.trim().toLowerCase() === captainName.trim().toLowerCase());
                const aliasVal = findDraftAlias(playerAliases, p.account_id, p.name);

                return (
                  <div
                    key={p.account_id || p.name}
                    className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-center gap-2 rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-1.5 min-w-0">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="truncate text-xs font-semibold text-slate-200">{p.name}</span>
                        {isCaptain && (
                          <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[9px] font-bold text-amber-300">
                            팀장
                          </span>
                        )}
                      </div>
                      <span className="shrink-0 text-[11px] font-bold tabular-nums">
                        <span className="text-sky-300">{p.kills}K</span>
                        {p.deaths > 0 && <span className="text-rose-300">/{p.deaths}D</span>}
                      </span>
                    </div>

                    <div className="relative flex items-center">
                      <input
                        type="text"
                        value={aliasVal}
                        onChange={(e) =>
                          setPlayerAliases((prev) =>
                            withUpdatedAlias(prev, p.account_id, p.name, e.target.value),
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void handleSaveAliases();
                          }
                        }}
                        placeholder="스트리머 닉네임 (선택)"
                        className="w-full rounded-md bg-slate-950 border border-slate-700 pl-2.5 pr-6 py-1 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                      />
                      {aliasVal && (
                        <button
                          type="button"
                          title="표시 이름 지우기"
                          onClick={() => {
                            const next = withUpdatedAlias(playerAliases, p.account_id, p.name, "");
                            setPlayerAliases(next);
                            void handleSaveAliases(next);
                          }}
                          className="absolute right-1.5 text-slate-400 hover:text-rose-300"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {captainName.trim() && !captainInDetected && (
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-center gap-2 rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-1.5">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="truncate text-xs font-semibold text-slate-200">
                  {captainName.trim()}
                </span>
                <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[9px] font-bold text-amber-300">
                  팀장
                </span>
              </div>
              <div className="relative flex items-center">
                <input
                  type="text"
                  value={findDraftAlias(
                    playerAliases,
                    team.captain_account_id ?? "",
                    captainName.trim(),
                  )}
                  onChange={(e) =>
                    setPlayerAliases((prev) =>
                      withUpdatedAlias(
                        prev,
                        team.captain_account_id ?? "",
                        captainName.trim(),
                        e.target.value,
                      ),
                    )
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSaveAliases();
                    }
                  }}
                  placeholder="스트리머 닉네임 (선택)"
                  className="w-full rounded-md bg-slate-950 border border-slate-700 pl-2.5 pr-6 py-1 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
                />
                {findDraftAlias(
                  playerAliases,
                  team.captain_account_id ?? "",
                  captainName.trim(),
                ) && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = withUpdatedAlias(
                        playerAliases,
                        team.captain_account_id ?? "",
                        captainName.trim(),
                        "",
                      );
                      setPlayerAliases(next);
                      void handleSaveAliases(next);
                    }}
                    className="absolute right-1.5 text-slate-400 hover:text-rose-300"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          )}

          {preRegisteredEntries.map(([k, v]) => (
            <div
              key={k}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-center gap-2 rounded-lg bg-slate-900/90 border border-slate-800 px-2.5 py-1.5"
            >
              <span className="truncate text-xs font-semibold text-slate-200">{k}</span>
              <div className="relative flex items-center">
                <input
                  type="text"
                  value={v}
                  onChange={(e) =>
                    setPlayerAliases((prev) => withUpdatedAlias(prev, "", k, e.target.value))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      void handleSaveAliases();
                    }
                  }}
                  className="w-full rounded-md bg-slate-950 border border-slate-700 pl-2.5 pr-6 py-1 text-xs text-white focus:outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  onClick={() => void handleRemoveAliasKey(k)}
                  className="absolute right-1.5 text-slate-400 hover:text-rose-300"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 pt-0.5">
            <input
              type="text"
              value={newIngameName}
              onChange={(e) => setNewIngameName(e.target.value)}
              placeholder="인게임 닉네임"
              className="flex-1 min-w-[110px] rounded-md bg-slate-950 border border-slate-700 px-2.5 py-1 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
            <input
              type="text"
              value={newStreamerName}
              onChange={(e) => setNewStreamerName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAddPreAlias();
                }
              }}
              placeholder="표시 이름 (스트리머명)"
              className="flex-1 min-w-[110px] rounded-md bg-slate-950 border border-slate-700 px-2.5 py-1 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-400"
            />
            <button
              type="button"
              disabled={savingAliases || !newIngameName.trim() || !newStreamerName.trim()}
              onClick={() => void handleAddPreAlias()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-amber-300 disabled:opacity-40 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              추가
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
