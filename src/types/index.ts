export type Shard = "steam" | "kakao";
export type GameMode = "squad" | "duo";
export type SessionStatus = "IDLE" | "RUNNING" | "PAUSED" | "TIME_OVER" | "FINALIZED";
export type MatchStatus = "VALID" | "VOID_CHEATER" | "EXCLUDED";
export type ApiKeyStatus = "missing" | "loaded" | "valid" | "invalid";
export type ScoringMode = "super" | "top10_bonus" | "death_penalty_top10_exempt" | "custom";
export type TeamId = "A" | "B";

export interface MapInfo {
  code: string;
  label: string;
  size: "large" | "small";
  default_chicken_bonus: number;
}

export interface RosterMember {
  account_id: string;
  name: string;
}

export interface PlayerStat {
  account_id: string;
  name: string;
  kills: number;
  deaths: number;
}

export interface RuleConfig {
  kill_points: number;
  scoring_mode: ScoringMode;
  enable_placement_points: boolean;
  placement_points_by_rank: Record<string, number>;
  enable_map_chicken_bonus: boolean;
  chicken_bonus_by_map: Record<string, number>;
  default_chicken_bonus: number;
  enable_top10_bonus: boolean;
  top10_bonus_points: number;
  enable_death_penalty: boolean;
  death_penalty_points: number;
  top10_exempts_death_penalty: boolean;
  chicken_survivor_bonus_enabled: boolean;
  chicken_survivor_bonus_per_player: number;
  enable_bot_kill_cap: boolean;
  max_bot_kills_per_match: number;
  enable_bot_kill_custom_points: boolean;
  bot_kill_points: number;
  always_fetch_enemy_killers: boolean;
}

export interface OverlayOptions {
  show_detail_stats: boolean;
  show_kills: boolean;
  show_placement_points: boolean;
  show_chickens: boolean;
  show_deaths: boolean;
  show_top10: boolean;
  show_player_stats: boolean;
  use_custom_player_names: boolean;
}

export interface RulePreset {
  id: string;
  name: string;
  builtin: boolean;
  rules: RuleConfig;
}

export interface ScoreBreakdown {
  kills: number;
  bot_kills?: number;
  counted_bot_kills?: number;
  kill_score: number;
  placement_points: number;
  chicken_bonus: number;
  top10_bonus: number;
  deaths: number;
  death_penalty: number;
  death_penalty_exempted: boolean;
  survivors_count: number;
  survivor_bonus: number;
  total_score: number;
}

export interface MatchRecord {
  record_id: string;
  match_id: string;
  team_id: TeamId;
  map_code: string;
  map_label: string;
  created_at: string;
  settled_at: string;
  rank: number;
  status: MatchStatus;
  breakdown: ScoreBreakdown;
  roster_members: RosterMember[];
  player_stats: PlayerStat[];
  enemy_killers: string[];
  telemetry_url?: string | null;
  telemetry_used: boolean;
  is_manual: boolean;
  locked_roster_on_this_match: boolean;
  note?: string | null;
}

export interface ScoreAdjustment {
  id: string;
  team_id: TeamId;
  delta: number;
  reason: string;
  created_at: string;
}

export interface TeamState {
  team_id: TeamId;
  captain_name: string;
  captain_account_id?: string | null;
  captain_verified: boolean;
  display_name: string;
  player_display_names: Record<string, string>;
  roster_lock_enabled: boolean;
  roster_locked: boolean;
  locked_roster: RosterMember[];
  manual_score_adjustment: number;
  total_score: number;
  valid_match_count: number;
  total_kills: number;
  total_kill_score: number;
  total_placement_points: number;
  total_chicken_placement_points: number;
  total_chickens: number;
  total_chicken_bonus: number;
  total_survivor_bonus: number;
  total_deaths: number;
  total_death_penalty: number;
  total_top10_count: number;
  total_top10_bonus: number;
  total_top10_exempted_matches: number;
  player_stats: PlayerStat[];
}

export interface FinalResult {
  winner_team_id: "A" | "B" | "DRAW" | null;
  winner_display_name: string;
  reason: string;
  team_a_score: number;
  team_b_score: number;
  finalized_at: string;
}

export interface RateLimitStatus {
  limit: number;
  remaining: number;
  reset_at?: string | null;
  recent_requests_60s: number;
  last_poll_at?: string | null;
  polling_active: boolean;
  last_error?: string | null;
}

export interface IgnoredMatchLog {
  match_id: string;
  team_id: TeamId;
  reason: string;
  created_at?: string | null;
  detected_at: string;
}

export interface SessionState {
  shard: Shard;
  game_mode: GameMode;
  status: SessionStatus;
  duration_minutes: number;
  poll_interval_seconds: number;
  session_start_time?: string | null;
  deadline?: string | null;
  paused_at?: string | null;
  paused_remaining_seconds?: number | null;
  teams: Record<TeamId, TeamState>;
  rules: RuleConfig;
  overlay_options: OverlayOptions;
  matches: MatchRecord[];
  adjustments: ScoreAdjustment[];
  ignored_matches: IgnoredMatchLog[];
  seen_match_ids: Record<string, string[]>;
  final_result?: FinalResult | null;
}

export interface StateEnvelope {
  session: SessionState;
  api_key_status: ApiKeyStatus;
  masked_api_key?: string | null;
  apikey_path: string;
  rate_limit: RateLimitStatus;
  server_time: string;
  demo_mode?: boolean;
}

export interface BannerEvent {
  id: string;
  kind: "MATCH_ADDED" | "MATCH_VOIDED" | "TIME_OVER" | "FINALIZED" | string;
  title: string;
  detail: string;
  team_id?: TeamId | null;
  created_at: string;
}

export interface SessionConfigRequest {
  shard: Shard;
  game_mode: GameMode;
  duration_minutes: number;
  poll_interval_seconds: number;
}
