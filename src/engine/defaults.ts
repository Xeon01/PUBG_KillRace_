import type {
  OverlayOptions,
  RuleConfig,
  RulePreset,
  SessionState,
  TeamId,
  TeamState,
} from "../types/index.ts";
import { chickenBonusMapBySize, defaultChickenBonusMap } from "./maps.ts";

export function defaultSuperPlacementPoints(): Record<string, number> {
  return {
    "1": 10.0,
    "2": 6.0,
    "3": 5.0,
    "4": 4.0,
    "5": 3.0,
    "6": 2.0,
    "7": 1.0,
    "8": 1.0,
  };
}

export function createDefaultRuleConfig(overrides: Partial<RuleConfig> = {}): RuleConfig {
  const base: RuleConfig = {
    kill_points: 1.0,
    scoring_mode: "super",
    enable_placement_points: true,
    placement_points_by_rank: defaultSuperPlacementPoints(),
    enable_map_chicken_bonus: false,
    chicken_bonus_by_map: defaultChickenBonusMap(),
    default_chicken_bonus: 6.0,
    enable_top10_bonus: false,
    top10_bonus_points: 3.0,
    enable_death_penalty: false,
    death_penalty_points: 3.0,
    top10_exempts_death_penalty: true,
    chicken_survivor_bonus_enabled: false,
    chicken_survivor_bonus_per_player: 1.0,
    enable_bot_kill_cap: false,
    max_bot_kills_per_match: 4,
    enable_bot_kill_custom_points: false,
    bot_kill_points: 0.5,
    always_fetch_enemy_killers: false,
  };
  return normalizeRuleConfig({ ...base, ...overrides });
}

/** Backfill legacy rule fields and ensure nested maps are well-formed (matches Pydantic validator). */
export function normalizeRuleConfig(raw: Partial<RuleConfig> | null | undefined): RuleConfig {
  const data = raw ? { ...raw } : {};
  const mode = data.scoring_mode;
  if (mode === "top10_bonus" || mode === "death_penalty_top10_exempt" || mode === "custom") {
    if (data.enable_placement_points === undefined) {
      data.enable_placement_points = false;
    }
    if (data.enable_map_chicken_bonus === undefined) {
      data.enable_map_chicken_bonus = true;
    }
  }

  return {
    kill_points: typeof data.kill_points === "number" ? data.kill_points : 1.0,
    scoring_mode: mode ?? "super",
    enable_placement_points:
      typeof data.enable_placement_points === "boolean" ? data.enable_placement_points : true,
    placement_points_by_rank: {
      ...defaultSuperPlacementPoints(),
      ...(data.placement_points_by_rank ?? {}),
    },
    enable_map_chicken_bonus:
      typeof data.enable_map_chicken_bonus === "boolean" ? data.enable_map_chicken_bonus : false,
    chicken_bonus_by_map: {
      ...defaultChickenBonusMap(),
      ...(data.chicken_bonus_by_map ?? {}),
    },
    default_chicken_bonus:
      typeof data.default_chicken_bonus === "number" ? data.default_chicken_bonus : 6.0,
    enable_top10_bonus:
      typeof data.enable_top10_bonus === "boolean" ? data.enable_top10_bonus : false,
    top10_bonus_points:
      typeof data.top10_bonus_points === "number" ? data.top10_bonus_points : 3.0,
    enable_death_penalty:
      typeof data.enable_death_penalty === "boolean" ? data.enable_death_penalty : false,
    death_penalty_points:
      typeof data.death_penalty_points === "number" ? data.death_penalty_points : 3.0,
    top10_exempts_death_penalty:
      typeof data.top10_exempts_death_penalty === "boolean"
        ? data.top10_exempts_death_penalty
        : true,
    chicken_survivor_bonus_enabled:
      typeof data.chicken_survivor_bonus_enabled === "boolean"
        ? data.chicken_survivor_bonus_enabled
        : false,
    chicken_survivor_bonus_per_player:
      typeof data.chicken_survivor_bonus_per_player === "number"
        ? data.chicken_survivor_bonus_per_player
        : 1.0,
    enable_bot_kill_cap:
      typeof data.enable_bot_kill_cap === "boolean" ? data.enable_bot_kill_cap : false,
    max_bot_kills_per_match:
      typeof data.max_bot_kills_per_match === "number" && !Number.isNaN(data.max_bot_kills_per_match)
        ? Math.max(0, Math.trunc(data.max_bot_kills_per_match))
        : 4,
    enable_bot_kill_custom_points:
      typeof data.enable_bot_kill_custom_points === "boolean"
        ? data.enable_bot_kill_custom_points
        : false,
    bot_kill_points:
      typeof data.bot_kill_points === "number" && !Number.isNaN(data.bot_kill_points)
        ? data.bot_kill_points
        : 0.5,
    always_fetch_enemy_killers:
      typeof data.always_fetch_enemy_killers === "boolean"
        ? data.always_fetch_enemy_killers
        : false,
  };
}

export function createDefaultOverlayOptions(
  overrides: Partial<OverlayOptions> = {},
): OverlayOptions {
  return {
    show_detail_stats: true,
    show_kills: true,
    show_placement_points: true,
    show_chickens: true,
    show_deaths: false,
    show_top10: true,
    show_player_stats: true,
    use_custom_player_names: true,
    ...overrides,
  };
}

export function createDefaultTeamState(
  teamId: TeamId,
  overrides: Partial<TeamState> = {},
): TeamState {
  return {
    team_id: teamId,
    captain_name: "",
    captain_account_id: null,
    captain_verified: false,
    display_name: `${teamId}팀`,
    player_display_names: {},
    roster_lock_enabled: true,
    roster_locked: false,
    locked_roster: [],
    manual_score_adjustment: 0.0,
    total_score: 0.0,
    valid_match_count: 0,
    total_kills: 0,
    total_kill_score: 0.0,
    total_placement_points: 0.0,
    total_chicken_placement_points: 0.0,
    total_chickens: 0,
    total_chicken_bonus: 0.0,
    total_survivor_bonus: 0.0,
    total_deaths: 0,
    total_death_penalty: 0.0,
    total_top10_count: 0,
    total_top10_bonus: 0.0,
    total_top10_exempted_matches: 0,
    player_stats: [],
    ...overrides,
  };
}

export function createDefaultSessionState(): SessionState {
  return {
    shard: "steam",
    game_mode: "squad",
    status: "IDLE",
    duration_minutes: 120,
    poll_interval_seconds: 15,
    session_start_time: null,
    deadline: null,
    paused_at: null,
    paused_remaining_seconds: null,
    teams: {
      A: createDefaultTeamState("A"),
      B: createDefaultTeamState("B"),
    },
    rules: createDefaultRuleConfig(),
    overlay_options: createDefaultOverlayOptions(),
    matches: [],
    adjustments: [],
    ignored_matches: [],
    seen_match_ids: { A: [], B: [] },
    final_result: null,
  };
}

export function getBuiltinPresets(): RulePreset[] {
  const baseMap = defaultChickenBonusMap();
  return [
    {
      id: "builtin-super-standard",
      name: "기본 · SUPER 룰 (등수별 10/6/5/4/3/2/1/1 · 1킬=1점)",
      builtin: true,
      rules: createDefaultRuleConfig(),
    },
    {
      id: "builtin-top10-standard",
      name: "맵별 치킨 + Top10 가산 (대형+10/소형+6 · Top10 +3 · 생존보너스)",
      builtin: true,
      rules: createDefaultRuleConfig({
        kill_points: 1.0,
        scoring_mode: "top10_bonus",
        enable_placement_points: false,
        enable_map_chicken_bonus: true,
        chicken_bonus_by_map: { ...baseMap },
        default_chicken_bonus: 6.0,
        enable_top10_bonus: true,
        top10_bonus_points: 3.0,
        enable_death_penalty: false,
        death_penalty_points: 3.0,
        top10_exempts_death_penalty: true,
        chicken_survivor_bonus_enabled: true,
        chicken_survivor_bonus_per_player: 1.0,
        always_fetch_enemy_killers: false,
      }),
    },
    {
      id: "builtin-death-penalty-exempt",
      name: "데스 페널티(-3 · 대형+8/소형+5 · Top10 면제 · 치킨 생존보너스)",
      builtin: true,
      rules: createDefaultRuleConfig({
        kill_points: 1.0,
        scoring_mode: "death_penalty_top10_exempt",
        enable_placement_points: false,
        enable_map_chicken_bonus: true,
        chicken_bonus_by_map: chickenBonusMapBySize(8.0, 5.0),
        default_chicken_bonus: 5.0,
        enable_top10_bonus: false,
        top10_bonus_points: 0.0,
        enable_death_penalty: true,
        death_penalty_points: 3.0,
        top10_exempts_death_penalty: true,
        chicken_survivor_bonus_enabled: true,
        chicken_survivor_bonus_per_player: 1.0,
        always_fetch_enemy_killers: false,
      }),
    },
    {
      id: "builtin-pure-kill-chicken",
      name: "스피드 킬내기 (1킬=1점 · 맵별 치킨만)",
      builtin: true,
      rules: createDefaultRuleConfig({
        kill_points: 1.0,
        scoring_mode: "custom",
        enable_placement_points: false,
        enable_map_chicken_bonus: true,
        chicken_bonus_by_map: { ...baseMap },
        default_chicken_bonus: 6.0,
        enable_top10_bonus: false,
        top10_bonus_points: 0.0,
        enable_death_penalty: false,
        death_penalty_points: 0.0,
        top10_exempts_death_penalty: true,
        chicken_survivor_bonus_enabled: false,
        chicken_survivor_bonus_per_player: 1.0,
        always_fetch_enemy_killers: false,
      }),
    },
  ];
}

export function getEffectiveTeamDisplayName(team: TeamState): string {
  if (team.display_name.trim()) return team.display_name.trim();
  if (team.captain_name.trim()) return team.captain_name.trim();
  return `${team.team_id}팀`;
}
