import { useEffect, useMemo, useRef, useState } from "react";
import {
  doesTop10AffectScore,
  formatCountdown,
  formatScore,
  getEffectivePlayerName,
  getEffectiveTeamName,
  useOverlaySession,
} from "../api/client";
import type { MatchRecord, OverlayOptions, PlayerStat, RuleConfig, TeamState } from "../types";

const DEFAULT_OVERLAY_OPTIONS: OverlayOptions = {
  show_detail_stats: true,
  show_kills: true,
  show_placement_points: true,
  show_chickens: true,
  show_deaths: false,
  show_top10: true,
  show_player_stats: true,
  use_custom_player_names: true,
};

function TeamPlayerStatsGrid({
  team,
  players,
  showKills,
  showDeaths,
  useCustomNames,
}: {
  team: TeamState;
  players: PlayerStat[];
  showKills: boolean;
  showDeaths: boolean;
  useCustomNames: boolean;
}) {
  if ((!showKills && !showDeaths) || players.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-1.5 pt-1.5 border-t border-white/10">
      {players.map((p) => (
        <div
          key={p.account_id}
          className="flex items-center justify-between gap-2 rounded bg-white/5 px-2 py-0.5 min-w-0"
        >
          <span className="truncate text-[11px] font-semibold text-slate-200 hud-text-shadow">
            {getEffectivePlayerName(team, p, useCustomNames)}
          </span>
          <span className="shrink-0 text-[11px] font-bold tabular-nums hud-text-shadow">
            {showKills && <span className="text-slate-100">{p.kills}K</span>}
            {showKills && showDeaths && <span className="text-slate-500 mx-0.5">/</span>}
            {showDeaths && <span className="text-rose-300">{p.deaths}D</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

interface DetailChip {
  key: string;
  label: string;
  scoreSuffix: string | null;
  cls: string;
}

function buildTeamDetailChips(
  team: TeamState,
  rules: RuleConfig,
  options: OverlayOptions,
): DetailChip[] {
  if (!options.show_detail_stats) return [];
  const chips: DetailChip[] = [];

  if (options.show_kills) {
    const scoreSuffix =
      rules.kill_points !== 1 || team.total_kill_score !== team.total_kills
        ? `(+${formatScore(team.total_kill_score)})`
        : null;
    chips.push({
      key: "kills",
      label: `킬 ${team.total_kills}`,
      scoreSuffix,
      cls: "bg-white/10 border-white/15 text-slate-100",
    });
  }

  if (options.show_placement_points && rules.enable_placement_points) {
    chips.push({
      key: "placement",
      label: "순위",
      scoreSuffix: `+${formatScore(team.total_placement_points)}`,
      cls: "bg-indigo-500/15 border-indigo-400/35 text-indigo-200",
    });
  }

  if (options.show_chickens) {
    const chickenPoints =
      Math.round(
        (team.total_chicken_bonus + team.total_survivor_bonus + team.total_chicken_placement_points) *
          100,
      ) / 100;
    chips.push({
      key: "chickens",
      label: `치킨 ${team.total_chickens}`,
      scoreSuffix: `(+${formatScore(chickenPoints)})`,
      cls: "bg-amber-500/15 border-amber-400/35 text-amber-200",
    });
  }

  if (options.show_deaths) {
    let scoreSuffix: string | null = null;
    if (team.total_death_penalty > 0) {
      scoreSuffix = `(-${formatScore(team.total_death_penalty)})`;
    } else if (rules.enable_death_penalty && team.total_deaths > 0) {
      scoreSuffix = "(면제)";
    } else if (rules.enable_death_penalty) {
      scoreSuffix = "(0)";
    }
    chips.push({
      key: "deaths",
      label: `데스 ${team.total_deaths}`,
      scoreSuffix,
      cls: "bg-rose-500/15 border-rose-400/35 text-rose-200",
    });
  }

  if (options.show_top10 && doesTop10AffectScore(rules)) {
    const hasTop10Bonus = rules.enable_top10_bonus && rules.top10_bonus_points !== 0;
    const hasTop10Exempt =
      rules.enable_death_penalty &&
      rules.death_penalty_points !== 0 &&
      rules.top10_exempts_death_penalty;
    let scoreSuffix: string;
    if (hasTop10Bonus && hasTop10Exempt && team.total_top10_exempted_matches > 0) {
      scoreSuffix = `(+${formatScore(team.total_top10_bonus)}·면제)`;
    } else if (hasTop10Bonus) {
      scoreSuffix = `(+${formatScore(team.total_top10_bonus)})`;
    } else {
      scoreSuffix = "(면제)";
    }
    chips.push({
      key: "top10",
      label: `Top10 ${team.total_top10_count}`,
      scoreSuffix,
      cls: "bg-emerald-500/15 border-emerald-400/35 text-emerald-200",
    });
  }

  return chips;
}

function summarizeRules(rules: RuleConfig): string[] {
  const chips: string[] = [];
  if (rules.scoring_mode === "super" && rules.enable_placement_points) {
    chips.push("SUPER 룰");
  }
  chips.push(`킬 +${formatScore(rules.kill_points)}`);
  if (rules.enable_placement_points) {
    const p1 = rules.placement_points_by_rank["1"] ?? 0;
    const p8 = rules.placement_points_by_rank["8"] ?? 0;
    chips.push(`순위 1위+${formatScore(p1)}~8위+${formatScore(p8)}`);
  }
  if (rules.enable_map_chicken_bonus) {
    const erangel = rules.chicken_bonus_by_map["Baltic_Main"] ?? rules.default_chicken_bonus;
    const sanhok = rules.chicken_bonus_by_map["Savage_Main"] ?? rules.default_chicken_bonus;
    if (erangel === sanhok) {
      chips.push(`치킨 +${formatScore(erangel)}`);
    } else {
      chips.push(`치킨 대형+${formatScore(erangel)}/소형+${formatScore(sanhok)}`);
    }
  }
  if (rules.enable_top10_bonus && rules.top10_bonus_points > 0) {
    chips.push(`Top10 +${formatScore(rules.top10_bonus_points)}`);
  }
  if (rules.enable_death_penalty && rules.death_penalty_points > 0) {
    chips.push(
      rules.top10_exempts_death_penalty
        ? `데스 -${formatScore(rules.death_penalty_points)}(Top10면제)`
        : `데스 -${formatScore(rules.death_penalty_points)}`,
    );
  }
  if (rules.chicken_survivor_bonus_enabled) {
    chips.push(`생존 +${formatScore(rules.chicken_survivor_bonus_per_player)}`);
  }
  if (rules.enable_bot_kill_cap) {
    chips.push(
      rules.max_bot_kills_per_match === 0
        ? "봇킬 제외"
        : `봇킬 최대 ${rules.max_bot_kills_per_match}`,
    );
  }
  if (rules.enable_bot_kill_custom_points) {
    chips.push(`봇킬 +${formatScore(rules.bot_kill_points)}`);
  }
  return chips;
}

function formatBreakdownText(match: MatchRecord): string {
  const b = match.breakdown;
  const parts: string[] = [];
  if (b.placement_points > 0) {
    parts.push(`순위(+${formatScore(b.placement_points)})`);
  }
  if (match.rank === 1 && b.chicken_bonus > 0) {
    parts.push(`치킨(+${formatScore(b.chicken_bonus)})`);
  }
  const botKills = b.bot_kills ?? 0;
  const countedBot = b.counted_bot_kills ?? botKills;
  const botLabel =
    botKills > 0
      ? countedBot !== botKills
        ? `(봇 ${countedBot}/${botKills})`
        : `(봇 ${botKills})`
      : "";
  parts.push(`${b.kills}킬${botLabel}(+${formatScore(b.kill_score)})`);
  if (b.top10_bonus > 0) {
    parts.push(`Top10(+${formatScore(b.top10_bonus)})`);
  }
  if (b.survivor_bonus > 0) {
    parts.push(`생존${b.survivors_count}(+${formatScore(b.survivor_bonus)})`);
  }
  if (b.death_penalty > 0) {
    parts.push(`데스${b.deaths}(-${formatScore(b.death_penalty)})`);
  } else if (b.death_penalty_exempted && b.deaths > 0) {
    parts.push(`데스면제`);
  }
  return `${match.map_label} #${match.rank} ${parts.join(" · ")} = ${b.total_score >= 0 ? "+" : ""}${formatScore(b.total_score)}점`;
}

export function OverlayPage({ roomId }: { roomId?: string | null }) {
  const { envelope, banner, remainingSeconds } = useOverlaySession(roomId);
  const [popA, setPopA] = useState(false);
  const [popB, setPopB] = useState(false);
  const prevScoresRef = useRef<{ a: number | null; b: number | null }>({ a: null, b: null });

  useEffect(() => {
    document.documentElement.classList.add("overlay-mode");
    document.body.classList.add("overlay-mode");
    return () => {
      document.documentElement.classList.remove("overlay-mode");
      document.body.classList.remove("overlay-mode");
    };
  }, []);

  const teamA = envelope?.session.teams.A;
  const teamB = envelope?.session.teams.B;

  useEffect(() => {
    if (!teamA || !teamB) return;
    if (prevScoresRef.current.a !== null && prevScoresRef.current.a !== teamA.total_score) {
      setPopA(true);
      const t = window.setTimeout(() => setPopA(false), 650);
      prevScoresRef.current.a = teamA.total_score;
      return () => window.clearTimeout(t);
    }
    prevScoresRef.current.a = teamA.total_score;
  }, [teamA?.total_score]);

  useEffect(() => {
    if (!teamA || !teamB) return;
    if (prevScoresRef.current.b !== null && prevScoresRef.current.b !== teamB.total_score) {
      setPopB(true);
      const t = window.setTimeout(() => setPopB(false), 650);
      prevScoresRef.current.b = teamB.total_score;
      return () => window.clearTimeout(t);
    }
    prevScoresRef.current.b = teamB.total_score;
  }, [teamB?.total_score]);

  const latestValidMatch = useMemo(() => {
    if (!envelope) return null;
    const valid = envelope.session.matches.filter((m) => m.status === "VALID");
    return valid.length > 0 ? valid[valid.length - 1] : null;
  }, [envelope]);

  if (!envelope || !teamA || !teamB) {
    return null;
  }

  const session = envelope.session;
  const ruleChips = summarizeRules(session.rules);
  const overlayOptions = {
    ...DEFAULT_OVERLAY_OPTIONS,
    ...(session.overlay_options ?? {}),
  };
  const chipsA = buildTeamDetailChips(teamA, session.rules, overlayOptions);
  const chipsB = buildTeamDetailChips(teamB, session.rules, overlayOptions);

  const statusBadge = (() => {
    switch (session.status) {
      case "RUNNING":
        return { text: "LIVE", cls: "bg-emerald-500/90 text-slate-950" };
      case "PAUSED":
        return { text: "PAUSED", cls: "bg-amber-400/90 text-slate-950" };
      case "TIME_OVER":
        return { text: "TIME OVER · 막판 정산 대기", cls: "bg-rose-500/95 text-white animate-pulse" };
      case "FINALIZED":
        return { text: "FINAL RESULT", cls: "bg-sky-400/95 text-slate-950" };
      default:
        return { text: "READY", cls: "bg-slate-600/90 text-white" };
    }
  })();

  const latestTeamName =
    latestValidMatch?.team_id === "A"
      ? getEffectiveTeamName(teamA)
      : latestValidMatch?.team_id === "B"
        ? getEffectiveTeamName(teamB)
        : "";

  const showTeamPlayers =
    overlayOptions.show_detail_stats &&
    overlayOptions.show_player_stats &&
    (overlayOptions.show_kills || overlayOptions.show_deaths);

  const latestMatchPlayersSummary = (() => {
    if (!showTeamPlayers || !latestValidMatch) return "";
    const latestTeam = latestValidMatch.team_id === "A" ? teamA : teamB;
    const useCustom = overlayOptions.use_custom_player_names;
    const active = (latestValidMatch.player_stats ?? [])
      .filter(
        (p) =>
          (overlayOptions.show_kills && p.kills > 0) ||
          (overlayOptions.show_deaths && p.deaths > 0),
      )
      .sort(
        (a, b) =>
          b.kills - a.kills ||
          b.deaths - a.deaths ||
          getEffectivePlayerName(latestTeam, a, useCustom).localeCompare(
            getEffectivePlayerName(latestTeam, b, useCustom),
          ),
      );
    if (active.length === 0) return "";
    return active
      .map((p) => {
        const parts: string[] = [];
        if (overlayOptions.show_kills && p.kills > 0) parts.push(`${p.kills}K`);
        if (overlayOptions.show_deaths && p.deaths > 0) parts.push(`${p.deaths}D`);
        return `${getEffectivePlayerName(latestTeam, p, useCustom)} ${parts.join("/")}`;
      })
      .join(" · ");
  })();

  return (
    <div className="min-h-screen w-full bg-transparent p-4 select-none flex flex-col items-center">
      <div className="w-full max-w-[820px] flex flex-col gap-2">
        {/* Top Timer & Rule Summary Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-950/85 border border-white/15 px-4 py-2 backdrop-blur-md shadow-2xl">
          <div className="flex items-center gap-3">
            <span className={`px-2.5 py-0.5 rounded-md text-xs font-extrabold tracking-wider ${statusBadge.cls}`}>
              {statusBadge.text}
            </span>
            <span
              className={`font-mono text-2xl font-black tracking-tight tabular-nums hud-text-shadow ${
                session.status === "TIME_OVER"
                  ? "text-rose-400"
                  : remainingSeconds <= 300 && session.status === "RUNNING"
                    ? "text-amber-300"
                    : "text-white"
              }`}
            >
              {formatCountdown(remainingSeconds)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-2 py-0.5 rounded bg-white/10 text-[11px] font-semibold text-slate-200 uppercase">
              {session.game_mode === "squad" ? "스쿼드" : "듀오"}
            </span>
            {ruleChips.map((chip) => (
              <span
                key={chip}
                className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-400/30 text-[11px] font-semibold text-amber-200"
              >
                {chip}
              </span>
            ))}
          </div>
        </div>

        {/* Main Scoreboard */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-stretch rounded-2xl bg-slate-950/88 border border-white/15 overflow-hidden backdrop-blur-md shadow-2xl">
          {/* Team A */}
          <div className="flex flex-col justify-between gap-2 px-5 py-3 bg-gradient-to-r from-sky-500/20 via-sky-500/5 to-transparent border-r border-white/10">
            <div className="flex items-center justify-between">
              <div className="min-w-0 pr-3">
                <div className="text-xs font-bold uppercase tracking-widest text-sky-300 hud-text-shadow">
                  TEAM A · {teamA.valid_match_count}전
                </div>
                <div className="text-xl font-black text-white truncate hud-text-shadow">
                  {getEffectiveTeamName(teamA)}
                </div>
              </div>
              <div
                className={`text-4xl font-black tabular-nums text-sky-300 hud-text-shadow transition-transform ${
                  popA ? "animate-score-pop text-white" : ""
                }`}
              >
                {formatScore(teamA.total_score)}
              </div>
            </div>

            {chipsA.length > 0 && (
              <div className="flex flex-wrap items-center justify-start gap-1.5">
                {chipsA.map((chip) => (
                  <span
                    key={chip.key}
                    className={`px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums hud-text-shadow ${chip.cls}`}
                  >
                    {chip.label}
                    {chip.scoreSuffix ? ` ${chip.scoreSuffix}` : ""}
                  </span>
                ))}
              </div>
            )}

            {showTeamPlayers && (
              <TeamPlayerStatsGrid
                team={teamA}
                players={teamA.player_stats ?? []}
                showKills={overlayOptions.show_kills}
                showDeaths={overlayOptions.show_deaths}
                useCustomNames={overlayOptions.use_custom_player_names}
              />
            )}
          </div>

          {/* Center VS */}
          <div className="flex items-center justify-center px-4 bg-slate-900/90 text-xs font-black tracking-widest text-slate-400">
            VS
          </div>

          {/* Team B */}
          <div className="flex flex-col justify-between gap-2 px-5 py-3 bg-gradient-to-l from-rose-500/20 via-rose-500/5 to-transparent border-l border-white/10">
            <div className="flex items-center justify-between">
              <div
                className={`text-4xl font-black tabular-nums text-rose-300 hud-text-shadow transition-transform ${
                  popB ? "animate-score-pop text-white" : ""
                }`}
              >
                {formatScore(teamB.total_score)}
              </div>
              <div className="min-w-0 pl-3 text-right">
                <div className="text-xs font-bold uppercase tracking-widest text-rose-300 hud-text-shadow">
                  {teamB.valid_match_count}전 · TEAM B
                </div>
                <div className="text-xl font-black text-white truncate hud-text-shadow">
                  {getEffectiveTeamName(teamB)}
                </div>
              </div>
            </div>

            {chipsB.length > 0 && (
              <div className="flex flex-wrap items-center justify-end gap-1.5">
                {chipsB.map((chip) => (
                  <span
                    key={chip.key}
                    className={`px-2 py-0.5 rounded-md border text-[11px] font-bold tabular-nums hud-text-shadow ${chip.cls}`}
                  >
                    {chip.label}
                    {chip.scoreSuffix ? ` ${chip.scoreSuffix}` : ""}
                  </span>
                ))}
              </div>
            )}

            {showTeamPlayers && (
              <TeamPlayerStatsGrid
                team={teamB}
                players={teamB.player_stats ?? []}
                showKills={overlayOptions.show_kills}
                showDeaths={overlayOptions.show_deaths}
                useCustomNames={overlayOptions.use_custom_player_names}
              />
            )}
          </div>
        </div>

        {/* Latest Match Bar */}
        {latestValidMatch && (
          <div className="rounded-xl bg-slate-950/82 border border-white/10 px-4 py-1.5 flex flex-col gap-0.5 text-xs text-slate-100 hud-text-shadow backdrop-blur-md">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-amber-300 shrink-0">직전 매치 · {latestTeamName}</span>
              <span className="font-semibold truncate">{formatBreakdownText(latestValidMatch)}</span>
            </div>
            {latestMatchPlayersSummary && (
              <div className="text-[11px] text-slate-300 truncate text-right">
                기록: {latestMatchPlayersSummary}
              </div>
            )}
          </div>
        )}

        {/* Void / Match / Finalize Alert Banner */}
        {banner && (
          <div
            className={`animate-banner-slide rounded-xl px-4 py-2.5 border backdrop-blur-md shadow-xl flex items-center justify-between gap-3 ${
              banner.kind === "MATCH_VOIDED"
                ? "bg-rose-950/95 border-rose-400/70 text-rose-100"
                : banner.kind === "FINALIZED"
                  ? "bg-amber-950/95 border-amber-400/80 text-amber-100"
                  : "bg-slate-900/95 border-sky-400/60 text-slate-100"
            }`}
          >
            <div className="font-black text-sm tracking-wide hud-text-shadow">{banner.title}</div>
            {banner.detail && <div className="text-xs font-medium opacity-90">{banner.detail}</div>}
          </div>
        )}

        {/* Final Result Card */}
        {session.status === "FINALIZED" && session.final_result && (
          <div className="animate-banner-slide rounded-2xl bg-gradient-to-r from-amber-500/25 via-slate-950/95 to-amber-500/25 border-2 border-amber-400/80 px-6 py-4 text-center shadow-2xl backdrop-blur-md">
            <div className="text-xs font-extrabold uppercase tracking-[0.25em] text-amber-300">
              {session.final_result.winner_team_id === "DRAW"
                ? "FINAL RESULT · 무승부"
                : "FINAL RESULT · 최종 승리"}
            </div>
            <div className="mt-1 text-3xl font-black text-white hud-text-shadow">
              {session.final_result.winner_display_name}
            </div>
            <div className="mt-1 text-sm font-semibold text-amber-100">
              {formatScore(session.final_result.team_a_score)} :{" "}
              {formatScore(session.final_result.team_b_score)} · {session.final_result.reason}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
