import type {
  FinalResult,
  RuleConfig,
  ScoreBreakdown,
  SessionState,
  TeamId,
} from "../types/index.ts";
import { getEffectiveTeamDisplayName } from "./defaults.ts";
import { normalizeMapCode } from "./maps.ts";

export interface TelemetryAnalysis {
  deaths: number;
  survivors_count: number;
  enemy_killers: string[];
  deaths_by_player: Record<string, number>;
  bot_kills: number;
  bot_kills_by_player: Record<string, number>;
}

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function formatScoreCompact(val: number): string {
  return Number.isInteger(val) ? String(val) : String(Number(val.toFixed(6)));
}

export function requiresTelemetryForScoring(
  rules: RuleConfig,
  rank: number,
  trackDeaths = false,
): boolean {
  if (rules.enable_death_penalty) return true;
  if (trackDeaths) return true;
  if (rules.chicken_survivor_bonus_enabled && rank === 1) return true;
  if (rules.enable_bot_kill_cap || rules.enable_bot_kill_custom_points) return true;
  if (rules.always_fetch_enemy_killers) return true;
  return false;
}

type AnyObj = Record<string, unknown>;

function asObj(val: unknown): AnyObj | null {
  return val !== null && typeof val === "object" && !Array.isArray(val) ? (val as AnyObj) : null;
}

function extractCharacter(obj: unknown): AnyObj | null {
  const rec = asObj(obj);
  if (!rec) return null;
  const nested = asObj(rec.character);
  if (nested) return nested;
  if ("accountId" in rec || "name" in rec) return rec;
  return null;
}

function isGroggyFlag(wrapper: AnyObj, char: AnyObj): boolean {
  return Boolean(wrapper.isGroggy || char.isGroggy);
}

export function analyzeTelemetry(
  events: Array<Record<string, unknown>>,
  rosterAccountIds: Set<string>,
): TelemetryAnalysis {
  if (!events.length || rosterAccountIds.size === 0) {
    return {
      deaths: 0,
      survivors_count: 0,
      enemy_killers: [],
      deaths_by_player: {},
      bot_kills: 0,
      bot_kills_by_player: {},
    };
  }

  const indexed = events.map((ev, idx) => ({ ev, idx }));
  indexed.sort((a, b) => {
    const da = String(a.ev?._D ?? "");
    const db = String(b.ev?._D ?? "");
    if (da < db) return -1;
    if (da > db) return 1;
    return a.idx - b.idx;
  });

  const deadState: Record<string, boolean> = {};
  const groggyState: Record<string, boolean> = {};
  const deathsByPlayer: Record<string, number> = {};
  const botKillsByPlayer: Record<string, number> = {};
  for (const accId of rosterAccountIds) {
    deadState[accId] = false;
    groggyState[accId] = false;
    deathsByPlayer[accId] = 0;
    botKillsByPlayer[accId] = 0;
  }

  let deaths = 0;
  let botKills = 0;
  const enemyKillers: string[] = [];
  const seenKillers = new Set<string>();
  let matchEndEvent: AnyObj | null = null;

  for (const { ev } of indexed) {
    const event = asObj(ev);
    if (!event) continue;
    const etype = String(event._T ?? "");

    if (etype === "LogPlayerKillV2" || etype === "LogPlayerKill") {
      const victim = extractCharacter(event.victim);
      if (victim) {
        const victimId = String(victim.accountId ?? "");
        if (rosterAccountIds.has(victimId)) {
          deaths += 1;
          deathsByPlayer[victimId] = (deathsByPlayer[victimId] ?? 0) + 1;
          deadState[victimId] = true;
          groggyState[victimId] = false;

          const attacker =
            extractCharacter(event.killer) ??
            extractCharacter(event.finisher) ??
            extractCharacter(event.dBNOMaker);
          if (attacker) {
            const attackerId = String(attacker.accountId ?? "");
            const attackerName = String(attacker.name ?? "").trim();
            if (attackerName && !rosterAccountIds.has(attackerId)) {
              if (!seenKillers.has(attackerName)) {
                seenKillers.add(attackerName);
                enemyKillers.push(attackerName);
              }
            }
          }
        } else if (victimId.toLowerCase().startsWith("ai.")) {
          const killer = extractCharacter(event.killer);
          if (killer) {
            const killerId = String(killer.accountId ?? "");
            if (rosterAccountIds.has(killerId)) {
              botKills += 1;
              botKillsByPlayer[killerId] = (botKillsByPlayer[killerId] ?? 0) + 1;
            }
          }
        }
      }
    } else if (etype === "LogPlayerMakeGroggy") {
      const victim = extractCharacter(event.victim);
      if (victim) {
        const victimId = String(victim.accountId ?? "");
        if (rosterAccountIds.has(victimId)) {
          groggyState[victimId] = true;
        }
      }
    } else if (etype === "LogPlayerRevive") {
      const victim = extractCharacter(event.victim);
      if (victim) {
        const victimId = String(victim.accountId ?? "");
        if (rosterAccountIds.has(victimId)) {
          groggyState[victimId] = false;
        }
      }
    } else if (etype === "LogPlayerRedeploy" || etype === "LogPlayerRedeployBRStart") {
      const char = extractCharacter(event.character ?? event.victim);
      if (char) {
        const charId = String(char.accountId ?? "");
        if (rosterAccountIds.has(charId)) {
          deadState[charId] = false;
          groggyState[charId] = false;
        }
      }
    } else if (etype === "LogMatchEnd") {
      matchEndEvent = event;
    }
  }

  const endCharsById: Record<string, [AnyObj, AnyObj]> = {};
  if (matchEndEvent && Array.isArray(matchEndEvent.characters)) {
    for (const rawItem of matchEndEvent.characters) {
      const item = asObj(rawItem);
      if (!item) continue;
      const char = extractCharacter(item);
      if (char) {
        const accId = String(char.accountId ?? "");
        if (rosterAccountIds.has(accId)) {
          endCharsById[accId] = [item, char];
        }
      }
    }
  }

  let survivorsCount = 0;
  for (const accId of rosterAccountIds) {
    if (deadState[accId]) continue;
    const endPair = endCharsById[accId];
    if (endPair) {
      const [wrapper, char] = endPair;
      const health = Number(char.health ?? 0) || 0;
      if (health > 0 || isGroggyFlag(wrapper, char) || groggyState[accId]) {
        survivorsCount += 1;
      }
    } else {
      survivorsCount += 1;
    }
  }

  return {
    deaths,
    survivors_count: survivorsCount,
    enemy_killers: enemyKillers,
    deaths_by_player: deathsByPlayer,
    bot_kills: botKills,
    bot_kills_by_player: botKillsByPlayer,
  };
}

export function calculateScore(
  rules: RuleConfig,
  mapCode: string,
  rank: number,
  kills: number,
  deaths = 0,
  survivorsCount = 0,
  botKills = 0,
): ScoreBreakdown {
  const normalizedMap = normalizeMapCode(mapCode);
  const clampedBotKills = Math.max(0, Math.min(kills, Math.trunc(botKills)));
  const humanKills = Math.max(0, kills - clampedBotKills);
  const countedBotKills = rules.enable_bot_kill_cap
    ? Math.min(clampedBotKills, Math.max(0, Math.trunc(rules.max_bot_kills_per_match)))
    : clampedBotKills;

  let killScore: number;
  if (!rules.enable_bot_kill_cap && !rules.enable_bot_kill_custom_points) {
    killScore = round2(kills * rules.kill_points);
  } else {
    const effectiveBotPoints = rules.enable_bot_kill_custom_points
      ? rules.bot_kill_points
      : rules.kill_points;
    killScore = round2(humanKills * rules.kill_points + countedBotKills * effectiveBotPoints);
  }

  let placementPoints = 0.0;
  if (rules.enable_placement_points) {
    placementPoints = round2(Number(rules.placement_points_by_rank[String(rank)] ?? 0.0));
  }

  let chickenBonus = 0.0;
  if (rank === 1 && rules.enable_map_chicken_bonus) {
    chickenBonus = Number(
      rules.chicken_bonus_by_map[normalizedMap] ?? rules.default_chicken_bonus,
    );
  }

  const isTop10 = rank >= 1 && rank <= 10;
  const top10Bonus =
    rules.enable_top10_bonus && isTop10 ? Number(rules.top10_bonus_points) : 0.0;

  let deathPenalty = 0.0;
  let deathPenaltyExempted = false;
  if (rules.enable_death_penalty && deaths > 0) {
    if (rules.top10_exempts_death_penalty && isTop10) {
      deathPenaltyExempted = true;
      deathPenalty = 0.0;
    } else {
      deathPenalty = round2(deaths * rules.death_penalty_points);
    }
  }

  let survivorBonus = 0.0;
  const effectiveSurvivors = rank === 1 ? survivorsCount : 0;
  if (rank === 1 && rules.chicken_survivor_bonus_enabled && effectiveSurvivors > 0) {
    survivorBonus = round2(effectiveSurvivors * rules.chicken_survivor_bonus_per_player);
  }

  const totalScore = round2(
    killScore + placementPoints + chickenBonus + top10Bonus + survivorBonus - deathPenalty,
  );

  return {
    kills,
    bot_kills: clampedBotKills,
    counted_bot_kills: countedBotKills,
    kill_score: killScore,
    placement_points: placementPoints,
    chicken_bonus: chickenBonus,
    top10_bonus: top10Bonus,
    deaths,
    death_penalty: deathPenalty,
    death_penalty_exempted: deathPenaltyExempted,
    survivors_count: effectiveSurvivors,
    survivor_bonus: survivorBonus,
    total_score: totalScore,
  };
}

function getTeamTotalScore(state: SessionState, teamId: TeamId): number {
  const team = state.teams[teamId];
  const validScore = state.matches
    .filter((m) => m.team_id === teamId && m.status === "VALID")
    .reduce((acc, m) => acc + m.breakdown.total_score, 0);
  return round2(validScore + team.manual_score_adjustment);
}

export function determineWinner(
  state: SessionState,
  nowIso: string = new Date().toISOString(),
): FinalResult {
  const scoreA = getTeamTotalScore(state, "A");
  const scoreB = getTeamTotalScore(state, "B");
  const teamA = state.teams.A;
  const teamB = state.teams.B;

  if (scoreA === scoreB) {
    return {
      winner_team_id: "DRAW",
      winner_display_name: "무승부 (DRAW)",
      reason: `총점 동점 (${formatScoreCompact(scoreA)}점 vs ${formatScoreCompact(scoreB)}점)`,
      team_a_score: scoreA,
      team_b_score: scoreB,
      finalized_at: nowIso,
    };
  }

  const winnerId: TeamId = scoreA > scoreB ? "A" : "B";
  const winnerTeam = winnerId === "A" ? teamA : teamB;
  const wScore = winnerId === "A" ? scoreA : scoreB;
  const lScore = winnerId === "A" ? scoreB : scoreA;

  return {
    winner_team_id: winnerId,
    winner_display_name: getEffectiveTeamDisplayName(winnerTeam),
    reason: `총점 우세 (${formatScoreCompact(wScore)}점 vs ${formatScoreCompact(lScore)}점)`,
    team_a_score: scoreA,
    team_b_score: scoreB,
    finalized_at: nowIso,
  };
}
