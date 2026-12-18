import type {
  ApiKeyStatus,
  BannerEvent,
  OverlayOptions,
  PlayerStat,
  RuleConfig,
  RulePreset,
  SessionConfigRequest,
  SessionState,
  StateEnvelope,
  TeamId,
  TeamState,
} from "../types/index.ts";
import {
  createDefaultSessionState,
  createDefaultTeamState,
  getEffectiveTeamDisplayName,
  normalizeRuleConfig,
} from "./defaults.ts";
import { getMapLabel, normalizeMapCode } from "./maps.ts";
import {
  BrowserPubgApiClient,
  PubgApiError,
  PubgAuthError,
  PubgRateLimitError,
  type IPubgClient,
} from "./pubgClient.ts";
import {
  extractCaptainRosterFromMatch,
  isGameModeCompatible,
  isMatchWithinTimeWindow,
  matchesLockedRoster,
  parseUtcIso,
} from "./rosterTracker.ts";
import {
  analyzeTelemetry,
  calculateScore,
  determineWinner,
  requiresTelemetryForScoring,
  round2,
} from "./ruleEngine.ts";
import {
  clearApiKey as clearStoredApiKey,
  generateShortId,
  loadApiKey,
  loadPresets,
  loadSessionState,
  maskApiKey,
  parseImportedPresets,
  saveApiKey as saveStoredApiKey,
  saveCustomPresets,
  saveSessionState,
  type StorageLike,
} from "./storage.ts";

export interface TeamUpdatePayload {
  captain_name?: string;
  display_name?: string;
  player_display_names?: Record<string, string>;
  roster_lock_enabled?: boolean;
}

export interface ManualMatchPayload {
  team_id: TeamId;
  map_code: string;
  rank: number;
  kills: number;
  bot_kills?: number;
  deaths: number;
  survivors_count: number;
  note?: string;
}

export type SessionStreamEvent =
  | { type: "state"; envelope: StateEnvelope }
  | { type: "banner"; banner: BannerEvent };

export type SessionListener = (event: SessionStreamEvent) => void;

export interface BrowserSessionManagerOptions {
  pubgClient?: IPubgClient;
  storage?: StorageLike | null;
  nowFn?: () => Date;
  demoMode?: boolean;
  persistEnabled?: boolean;
}

interface BackgroundTimerHandle {
  stop: () => void;
}

function startBackgroundPollTimer(intervalMs: number, onTick: () => void): BackgroundTimerHandle {
  // Use an inline Web Worker timer when available so Chrome background tabs don't throttle polling to 60s+
  if (typeof Worker !== "undefined" && typeof Blob !== "undefined" && typeof URL !== "undefined") {
    try {
      const code = `
        let timer = null;
        self.onmessage = function(e) {
          if (e.data && e.data.cmd === 'start') {
            if (timer) clearInterval(timer);
            timer = setInterval(function() { self.postMessage('tick'); }, e.data.intervalMs);
          } else if (e.data && e.data.cmd === 'stop') {
            if (timer) { clearInterval(timer); timer = null; }
          }
        };
      `;
      const blob = new Blob([code], { type: "application/javascript" });
      const blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(blobUrl);
      worker.onmessage = () => onTick();
      worker.postMessage({ cmd: "start", intervalMs });
      return {
        stop: () => {
          try {
            worker.postMessage({ cmd: "stop" });
            worker.terminate();
          } finally {
            URL.revokeObjectURL(blobUrl);
          }
        },
      };
    } catch {
      // Fall back to standard interval below (e.g., strict CSP without blob: worker)
    }
  }

  const handle = setInterval(onTick, intervalMs);
  return {
    stop: () => clearInterval(handle),
  };
}

export class BrowserSessionManager {
  readonly pubgClient: IPubgClient;
  readonly storage: StorageLike | null | undefined;
  readonly nowFn: () => Date;
  readonly demoMode: boolean;
  readonly persistEnabled: boolean;

  apiKey: string | null = null;
  apiKeyStatus: ApiKeyStatus = "missing";
  state: SessionState = createDefaultSessionState();
  presets: RulePreset[] = [];

  private readonly listeners = new Set<SessionListener>();
  private lockChain: Promise<void> = Promise.resolve();
  private pollTimer: BackgroundTimerHandle | null = null;
  private pollInFlight = false;
  private lastPollIntervalSec = 0;
  private visibilityListener: (() => void) | null = null;
  private lastTickAtMs = 0;

  constructor(options: BrowserSessionManagerOptions = {}) {
    this.pubgClient = options.pubgClient ?? new BrowserPubgApiClient();
    this.storage = options.storage;
    this.nowFn = options.nowFn ?? (() => new Date());
    this.demoMode = Boolean(options.demoMode);
    this.persistEnabled = options.persistEnabled ?? !this.demoMode;
  }

  private withLock<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.lockChain.then(() => fn());
    this.lockChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async startup(): Promise<StateEnvelope> {
    if (this.persistEnabled) {
      this.apiKey = loadApiKey(this.storage);
      if (this.apiKey) {
        this.pubgClient.setApiKey(this.apiKey);
        this.apiKeyStatus = "loaded";
      } else {
        this.pubgClient.setApiKey(null);
        this.apiKeyStatus = "missing";
      }
      this.state = loadSessionState(this.storage);
    } else if (this.demoMode) {
      this.apiKey = "demo-local-key-0000";
      this.pubgClient.setApiKey(this.apiKey);
      this.apiKeyStatus = "valid";
    }
    this.presets = loadPresets(this.storage);

    this.recomputeTeamTotals();
    this.checkTimerExpiry();
    this.persistState();

    if (this.state.status === "RUNNING" || this.state.status === "TIME_OVER") {
      this.ensurePollingLoop();
    }
    this.attachVisibilityHandler();
    return this.getEnvelope();
  }

  async shutdown(): Promise<void> {
    this.stopPollingLoop();
    this.detachVisibilityHandler();
    await this.pubgClient.close();
  }

  private attachVisibilityHandler(): void {
    if (
      this.visibilityListener ||
      typeof document === "undefined" ||
      typeof document.addEventListener !== "function"
    ) {
      return;
    }
    this.visibilityListener = () => {
      if (
        document.visibilityState === "visible" &&
        (this.state.status === "RUNNING" || this.state.status === "TIME_OVER")
      ) {
        const intervalMs = Math.max(5, this.state.poll_interval_seconds) * 1000;
        if (Date.now() - this.lastTickAtMs >= intervalMs) {
          void this.triggerPollTick();
        }
      }
    };
    document.addEventListener("visibilitychange", this.visibilityListener);
  }

  private detachVisibilityHandler(): void {
    if (
      this.visibilityListener &&
      typeof document !== "undefined" &&
      typeof document.removeEventListener === "function"
    ) {
      document.removeEventListener("visibilitychange", this.visibilityListener);
    }
    this.visibilityListener = null;
  }

  private persistState(): void {
    if (!this.persistEnabled) return;
    saveSessionState(this.state, this.storage);
  }

  private recomputeTeamTotals(): void {
    for (const teamId of ["A", "B"] as const) {
      const team = this.state.teams[teamId];
      const validMatches = this.state.matches.filter(
        (m) => m.team_id === teamId && m.status === "VALID",
      );
      const matchesScore = validMatches.reduce((sum, m) => sum + m.breakdown.total_score, 0);
      team.total_score = round2(matchesScore + team.manual_score_adjustment);
      team.valid_match_count = validMatches.length;
      team.total_kills = validMatches.reduce((sum, m) => sum + m.breakdown.kills, 0);
      team.total_kill_score = round2(
        validMatches.reduce((sum, m) => sum + m.breakdown.kill_score, 0),
      );
      team.total_placement_points = round2(
        validMatches.reduce((sum, m) => sum + m.breakdown.placement_points, 0),
      );
      team.total_chicken_placement_points = round2(
        validMatches
          .filter((m) => m.rank === 1)
          .reduce((sum, m) => sum + m.breakdown.placement_points, 0),
      );
      team.total_chickens = validMatches.filter((m) => m.rank === 1).length;
      team.total_chicken_bonus = round2(
        validMatches.reduce((sum, m) => sum + m.breakdown.chicken_bonus, 0),
      );
      team.total_survivor_bonus = round2(
        validMatches.reduce((sum, m) => sum + m.breakdown.survivor_bonus, 0),
      );
      team.total_deaths = validMatches.reduce((sum, m) => sum + m.breakdown.deaths, 0);
      team.total_death_penalty = round2(
        validMatches.reduce((sum, m) => sum + m.breakdown.death_penalty, 0),
      );
      team.total_top10_count = validMatches.filter((m) => m.rank >= 1 && m.rank <= 10).length;
      team.total_top10_bonus = round2(
        validMatches.reduce((sum, m) => sum + m.breakdown.top10_bonus, 0),
      );
      team.total_top10_exempted_matches = validMatches.filter(
        (m) => m.breakdown.death_penalty_exempted,
      ).length;

      const statsById = new Map<string, PlayerStat>();
      for (const member of team.locked_roster) {
        statsById.set(member.account_id, {
          account_id: member.account_id,
          name: member.name,
          kills: 0,
          deaths: 0,
        });
      }
      for (const match of validMatches) {
        for (const pstat of match.player_stats ?? []) {
          let entry = statsById.get(pstat.account_id);
          if (!entry) {
            entry = {
              account_id: pstat.account_id,
              name: pstat.name,
              kills: 0,
              deaths: 0,
            };
            statsById.set(pstat.account_id, entry);
          } else if (pstat.name) {
            entry.name = pstat.name;
          }
          entry.kills += pstat.kills;
          entry.deaths += pstat.deaths;
        }
      }
      team.player_stats = Array.from(statsById.values()).sort(
        (a, b) =>
          b.kills - a.kills ||
          a.deaths - b.deaths ||
          a.name.toLowerCase().localeCompare(b.name.toLowerCase()),
      );
    }
  }

  private checkTimerExpiry(): boolean {
    if (this.state.status !== "RUNNING" || !this.state.deadline) return false;
    const deadline = parseUtcIso(this.state.deadline);
    if (this.nowFn().getTime() >= deadline.getTime()) {
      this.state.status = "TIME_OVER";
      this.persistState();
      return true;
    }
    return false;
  }

  getEnvelope(): StateEnvelope {
    return {
      session: structuredClone(this.state),
      api_key_status: this.apiKeyStatus,
      masked_api_key: maskApiKey(this.apiKey),
      apikey_path: this.demoMode
        ? "데모 모드 (임시 저장)"
        : "이 브라우저에 저장",
      rate_limit: this.pubgClient.getRateLimitStatus(),
      server_time: this.nowFn().toISOString(),
      demo_mode: this.demoMode,
    };
  }

  subscribe(listener: SessionListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  broadcastState(): void {
    const envelope = this.getEnvelope();
    for (const listener of this.listeners) {
      try {
        listener({ type: "state", envelope });
      } catch {
        // ignore listener errors
      }
    }
  }

  broadcastBanner(
    kind: string,
    title: string,
    detail = "",
    teamId: TeamId | null = null,
  ): void {
    const banner: BannerEvent = {
      id: generateShortId(10),
      kind,
      title,
      detail,
      team_id: teamId,
      created_at: this.nowFn().toISOString(),
    };
    for (const listener of this.listeners) {
      try {
        listener({ type: "banner", banner });
      } catch {
        // ignore listener errors
      }
    }
  }

  private async triggerPollTick(): Promise<void> {
    if (this.pollInFlight) return;
    if (this.state.status !== "RUNNING" && this.state.status !== "TIME_OVER") {
      this.stopPollingLoop();
      return;
    }
    this.pollInFlight = true;
    this.lastTickAtMs = Date.now();
    try {
      await this.pollOnce();
    } catch (err) {
      this.pubgClient.lastError = err instanceof Error ? err.message : String(err);
      this.broadcastState();
    } finally {
      this.pollInFlight = false;
    }
  }

  private ensurePollingLoop(): void {
    const intervalSec = Math.max(5, this.state.poll_interval_seconds);
    if (this.pollTimer && this.lastPollIntervalSec === intervalSec) {
      this.pubgClient.pollingActive = true;
      return;
    }
    this.stopPollingLoop();
    this.lastPollIntervalSec = intervalSec;
    this.pubgClient.pollingActive = true;
    this.lastTickAtMs = Date.now();
    this.pollTimer = startBackgroundPollTimer(intervalSec * 1000, () => {
      void this.triggerPollTick();
    });
  }

  private stopPollingLoop(): void {
    this.pubgClient.pollingActive = false;
    if (this.pollTimer) {
      this.pollTimer.stop();
      this.pollTimer = null;
    }
    this.lastPollIntervalSec = 0;
  }

  // --- API Key Management ---

  async setAndValidateApiKey(apiKey: string, shard?: string): Promise<StateEnvelope> {
    const cleaned = apiKey.trim();
    const targetShard = shard ?? this.state.shard;
    try {
      await this.pubgClient.validateApiKey(cleaned, targetShard);
    } catch (err) {
      if (err instanceof PubgAuthError) {
        this.apiKeyStatus = "invalid";
        this.pubgClient.lastError = "401 Unauthorized: 유효하지 않은 PUBG API 키입니다.";
        this.broadcastState();
      }
      throw err;
    }

    if (this.persistEnabled) {
      saveStoredApiKey(cleaned, this.storage);
    }
    this.apiKey = cleaned;
    this.pubgClient.setApiKey(cleaned);
    this.apiKeyStatus = "valid";
    this.pubgClient.lastError = null;

    if (shard && (shard === "steam" || shard === "kakao") && shard !== this.state.shard) {
      if (this.state.status === "IDLE") {
        this.state.shard = shard;
        this.persistState();
      }
    }
    this.broadcastState();
    return this.getEnvelope();
  }

  async clearApiKey(): Promise<StateEnvelope> {
    return this.withLock(() => {
      if (this.persistEnabled) {
        clearStoredApiKey(this.storage);
      }
      this.apiKey = null;
      this.pubgClient.setApiKey(null);
      this.apiKeyStatus = "missing";
      this.pubgClient.lastError = null;
      this.broadcastState();
      return this.getEnvelope();
    });
  }

  // --- Team & Captain Management ---

  static normalizePlayerDisplayNames(
    team: TeamState,
    rawMap: Record<string, string>,
  ): Record<string, string> {
    const canonicalByLower = new Map<string, string>();
    const canonicalById = new Map<string, string>();

    if (team.captain_name.trim()) {
      const capName = team.captain_name.trim();
      canonicalByLower.set(capName.toLowerCase(), capName);
      if (team.captain_account_id) {
        canonicalById.set(team.captain_account_id, capName);
      }
    }
    for (const member of team.locked_roster) {
      if (member.name.trim()) {
        const mName = member.name.trim();
        canonicalByLower.set(mName.toLowerCase(), mName);
        if (member.account_id) {
          canonicalById.set(member.account_id, mName);
        }
      }
    }
    for (const pstat of team.player_stats) {
      if (pstat.name.trim()) {
        const pName = pstat.name.trim();
        canonicalByLower.set(pName.toLowerCase(), pName);
        if (pstat.account_id) {
          canonicalById.set(pstat.account_id, pName);
        }
      }
    }

    const normalized: Record<string, string> = {};
    const lowerToKey = new Map<string, string>();
    for (const [rawKey, rawVal] of Object.entries(rawMap)) {
      const key = rawKey.trim();
      const val = rawVal.trim();
      if (!key || !val) continue;
      const mapped =
        canonicalById.get(key) ?? canonicalByLower.get(key.toLowerCase()) ?? key;
      const lowered = mapped.toLowerCase();
      const prevKey = lowerToKey.get(lowered);
      if (prevKey !== undefined && prevKey !== mapped) {
        delete normalized[prevKey];
      }
      lowerToKey.set(lowered, mapped);
      normalized[mapped] = val;
    }
    return normalized;
  }

  async updateTeam(teamId: TeamId, payload: TeamUpdatePayload): Promise<StateEnvelope> {
    return this.withLock(() => {
      const team = this.state.teams[teamId];
      if (payload.display_name !== undefined) {
        team.display_name = payload.display_name.trim();
      }
      if (payload.captain_name !== undefined) {
        const cleanedCap = payload.captain_name.trim();
        if (cleanedCap !== team.captain_name) {
          team.captain_name = cleanedCap;
          team.captain_account_id = null;
          team.captain_verified = false;
        }
      }
      if (payload.player_display_names !== undefined) {
        team.player_display_names = BrowserSessionManager.normalizePlayerDisplayNames(
          team,
          payload.player_display_names,
        );
      }
      if (payload.roster_lock_enabled !== undefined) {
        team.roster_lock_enabled = payload.roster_lock_enabled;
        if (
          !payload.roster_lock_enabled &&
          (team.roster_locked || team.locked_roster.length > 0)
        ) {
          team.roster_locked = false;
          team.locked_roster = [];
          this.recomputeTeamTotals();
        }
      }
      this.persistState();
      this.broadcastState();
      return this.getEnvelope();
    });
  }

  async verifyCaptains(): Promise<{
    results: Record<
      string,
      { verified: boolean; reason?: string; account_id?: string; name?: string }
    >;
    envelope: StateEnvelope;
  }> {
    const names: string[] = [];
    for (const tid of ["A", "B"] as const) {
      const cap = this.state.teams[tid].captain_name.trim();
      if (cap) names.push(cap);
    }
    if (names.length === 0) {
      throw new PubgApiError("최소 한 팀 이상의 팀장 닉네임을 입력해주세요.", 400);
    }

    let found: Awaited<ReturnType<IPubgClient["getPlayersByNames"]>>;
    try {
      found = await this.pubgClient.getPlayersByNames(this.state.shard, names);
      if (this.apiKeyStatus === "loaded") {
        this.apiKeyStatus = "valid";
      }
    } catch (err) {
      if (err instanceof PubgAuthError) {
        this.apiKeyStatus = "invalid";
        this.pubgClient.lastError = "401 Unauthorized: API 키를 다시 확인하세요.";
        this.broadcastState();
      }
      throw err;
    }

    const results: Record<
      string,
      { verified: boolean; reason?: string; account_id?: string; name?: string }
    > = {};

    await this.withLock(() => {
      for (const tid of ["A", "B"] as const) {
        const team = this.state.teams[tid];
        const cap = team.captain_name.trim();
        if (!cap) {
          team.captain_verified = false;
          team.captain_account_id = null;
          results[tid] = { verified: false, reason: "미입력" };
          continue;
        }
        const player = found[cap.toLowerCase()];
        if (player) {
          team.captain_name = player.name;
          team.captain_account_id = player.account_id;
          team.captain_verified = true;
          results[tid] = {
            verified: true,
            account_id: player.account_id,
            name: player.name,
          };
        } else {
          team.captain_verified = false;
          team.captain_account_id = null;
          results[tid] = { verified: false, reason: "계정을 찾을 수 없음" };
        }
      }
      this.pubgClient.lastError = null;
      this.persistState();
      this.broadcastState();
    });

    return { results, envelope: this.getEnvelope() };
  }

  async unlockTeamRoster(teamId: TeamId): Promise<StateEnvelope> {
    return this.withLock(() => {
      const team = this.state.teams[teamId];
      team.roster_locked = false;
      team.locked_roster = [];
      this.recomputeTeamTotals();
      this.persistState();
      this.broadcastState();
      return this.getEnvelope();
    });
  }

  // --- Rules & Presets ---

  async updateRules(rules: RuleConfig): Promise<StateEnvelope> {
    return this.withLock(() => {
      this.state.rules = normalizeRuleConfig(rules);
      this.persistState();
      this.broadcastState();
      return this.getEnvelope();
    });
  }

  async updateOverlayOptions(options: OverlayOptions): Promise<StateEnvelope> {
    return this.withLock(() => {
      this.state.overlay_options = { ...options };
      this.persistState();
      this.broadcastState();
      return this.getEnvelope();
    });
  }

  async recalculateExistingMatches(): Promise<StateEnvelope> {
    return this.withLock(() => {
      for (const match of this.state.matches) {
        match.breakdown = calculateScore(
          this.state.rules,
          match.map_code,
          match.rank,
          match.breakdown.kills,
          match.breakdown.deaths,
          match.breakdown.survivors_count,
          match.breakdown.bot_kills ?? 0,
        );
      }
      this.recomputeTeamTotals();
      this.persistState();
      this.broadcastState();
      return this.getEnvelope();
    });
  }

  listPresets(): RulePreset[] {
    return this.presets;
  }

  async createPreset(name: string, rules: RuleConfig): Promise<RulePreset[]> {
    const cleaned = name.trim();
    if (!cleaned) {
      throw new Error("프리셋 이름을 입력해주세요.");
    }
    const preset: RulePreset = {
      id: `custom-${generateShortId(8)}`,
      name: cleaned,
      builtin: false,
      rules: normalizeRuleConfig(rules),
    };
    this.presets = [...this.presets, preset];
    saveCustomPresets(this.presets, this.storage);
    return this.presets;
  }

  async deletePreset(presetId: string): Promise<RulePreset[]> {
    const target = this.presets.find((p) => p.id === presetId);
    if (target && target.builtin) {
      throw new Error("기본 프리셋은 삭제할 수 없습니다.");
    }
    this.presets = this.presets.filter((p) => p.id !== presetId);
    saveCustomPresets(this.presets, this.storage);
    return this.presets;
  }

  async importPresets(rawJson: string): Promise<RulePreset[]> {
    const imported = parseImportedPresets(rawJson);
    const builtin = this.presets.filter((p) => p.builtin);
    const custom = this.presets.filter((p) => !p.builtin);

    for (const nextItem of imported) {
      const loweredName = nextItem.name.trim().toLowerCase();
      const idx = custom.findIndex(
        (existing) =>
          existing.id === nextItem.id || existing.name.trim().toLowerCase() === loweredName,
      );
      if (idx >= 0) {
        custom[idx] = { ...nextItem, id: custom[idx].id };
      } else {
        custom.push(nextItem);
      }
    }

    this.presets = [...builtin, ...custom];
    saveCustomPresets(this.presets, this.storage);
    return this.presets;
  }

  // --- Session & Timer Lifecycle ---

  async updateSessionConfig(config: SessionConfigRequest): Promise<StateEnvelope> {
    return this.withLock(() => {
      this.state.shard = config.shard;
      this.state.game_mode = config.game_mode;
      this.state.duration_minutes = Math.max(1, Math.min(1440, Math.trunc(config.duration_minutes)));
      this.state.poll_interval_seconds = Math.max(
        5,
        Math.min(300, Math.trunc(config.poll_interval_seconds)),
      );
      this.persistState();
      if (this.state.status === "RUNNING" || this.state.status === "TIME_OVER") {
        this.ensurePollingLoop();
      }
      this.broadcastState();
      return this.getEnvelope();
    });
  }

  async startSession(): Promise<StateEnvelope> {
    if (this.pubgClient.hasApiKey) {
      const needVerify = Object.values(this.state.teams).some(
        (t) => t.captain_name.trim() && !t.captain_verified,
      );
      if (needVerify) {
        await this.verifyCaptains();
      }
    }

    await this.withLock(() => {
      const now = this.nowFn();
      const deadline = new Date(now.getTime() + this.state.duration_minutes * 60_000);
      this.state.status = "RUNNING";
      this.state.session_start_time = now.toISOString();
      this.state.deadline = deadline.toISOString();
      this.state.paused_at = null;
      this.state.paused_remaining_seconds = null;
      this.state.final_result = null;
      this.recomputeTeamTotals();
      this.persistState();
    });

    this.ensurePollingLoop();
    this.broadcastState();
    return this.getEnvelope();
  }

  async pauseSession(): Promise<StateEnvelope> {
    await this.withLock(() => {
      if (this.state.status !== "RUNNING" || !this.state.deadline) {
        return;
      }
      const now = this.nowFn();
      const deadline = parseUtcIso(this.state.deadline);
      const remaining = Math.max(0, (deadline.getTime() - now.getTime()) / 1000);
      this.state.status = "PAUSED";
      this.state.paused_at = now.toISOString();
      this.state.paused_remaining_seconds = remaining;
      this.persistState();
    });
    this.stopPollingLoop();
    this.broadcastState();
    return this.getEnvelope();
  }

  async resumeSession(): Promise<StateEnvelope> {
    await this.withLock(() => {
      if (this.state.status !== "PAUSED") return;
      const now = this.nowFn();
      const remaining = this.state.paused_remaining_seconds ?? 0;
      this.state.deadline = new Date(now.getTime() + remaining * 1000).toISOString();
      this.state.paused_at = null;
      this.state.paused_remaining_seconds = null;
      this.state.status = remaining > 0 ? "RUNNING" : "TIME_OVER";
      this.persistState();
    });
    this.ensurePollingLoop();
    this.broadcastState();
    return this.getEnvelope();
  }

  async extendTimer(minutes: number): Promise<StateEnvelope> {
    await this.withLock(() => {
      const now = this.nowFn();
      if (this.state.status === "PAUSED") {
        const currentRem = this.state.paused_remaining_seconds ?? 0;
        this.state.paused_remaining_seconds = currentRem + minutes * 60;
      } else if (this.state.deadline) {
        const deadlineMs = parseUtcIso(this.state.deadline).getTime();
        const baseMs = Math.max(now.getTime(), deadlineMs);
        this.state.deadline = new Date(baseMs + minutes * 60_000).toISOString();
        if (this.state.status === "TIME_OVER") {
          this.state.status = "RUNNING";
        }
      }
      this.state.duration_minutes += minutes;
      this.persistState();
    });
    if (this.state.status === "RUNNING") {
      this.ensurePollingLoop();
    }
    this.broadcastState();
    return this.getEnvelope();
  }

  async finalizeSession(): Promise<StateEnvelope> {
    await this.withLock(() => {
      this.recomputeTeamTotals();
      this.state.final_result = determineWinner(this.state, this.nowFn().toISOString());
      this.state.status = "FINALIZED";
      this.persistState();
    });
    this.stopPollingLoop();
    if (this.state.final_result) {
      const winnerId = this.state.final_result.winner_team_id;
      this.broadcastBanner(
        "FINALIZED",
        `최종 결과 확정: ${this.state.final_result.winner_display_name}`,
        this.state.final_result.reason,
        winnerId === "A" || winnerId === "B" ? winnerId : null,
      );
    }
    this.broadcastState();
    return this.getEnvelope();
  }

  async resetSession(keepTeams = true, keepRules = true): Promise<StateEnvelope> {
    this.stopPollingLoop();
    await this.withLock(() => {
      const oldTeams = this.state.teams;
      const oldRules = this.state.rules;
      const oldOverlayOptions = this.state.overlay_options;
      const oldShard = this.state.shard;
      const oldMode = this.state.game_mode;
      const oldDuration = this.state.duration_minutes;
      const oldPoll = this.state.poll_interval_seconds;

      const fresh = createDefaultSessionState();
      fresh.shard = oldShard;
      fresh.game_mode = oldMode;
      fresh.duration_minutes = oldDuration;
      fresh.poll_interval_seconds = oldPoll;
      fresh.overlay_options = { ...oldOverlayOptions };

      if (keepRules) {
        fresh.rules = normalizeRuleConfig(oldRules);
      }
      if (keepTeams) {
        for (const tid of ["A", "B"] as const) {
          const prev = oldTeams[tid];
          fresh.teams[tid] = createDefaultTeamState(tid, {
            captain_name: prev.captain_name,
            captain_account_id: prev.captain_account_id,
            captain_verified: prev.captain_verified,
            display_name: prev.display_name,
            player_display_names: { ...prev.player_display_names },
            roster_lock_enabled: prev.roster_lock_enabled,
          });
        }
      }
      this.state = fresh;
      this.persistState();
    });
    this.broadcastState();
    return this.getEnvelope();
  }

  // --- Polling & Match Settlement ---

  private logIgnoredMatch(
    teamId: TeamId,
    matchId: string,
    reason: string,
    createdAt: string | null,
  ): void {
    this.state.ignored_matches.unshift({
      match_id: matchId,
      team_id: teamId,
      reason,
      created_at: createdAt,
      detected_at: this.nowFn().toISOString(),
    });
    if (this.state.ignored_matches.length > 50) {
      this.state.ignored_matches.length = 50;
    }
  }

  async pollOnce(): Promise<StateEnvelope> {
    let timerChanged = false;
    let shouldExit = false;
    const captainsByTeam: Partial<Record<TeamId, string>> = {};

    await this.withLock(() => {
      timerChanged = this.checkTimerExpiry();
      if (this.state.status !== "RUNNING" && this.state.status !== "TIME_OVER") {
        shouldExit = true;
        return;
      }
      if (!this.pubgClient.hasApiKey) {
        shouldExit = true;
        return;
      }
      for (const tid of ["A", "B"] as const) {
        const cap = this.state.teams[tid].captain_name.trim();
        if (cap) {
          captainsByTeam[tid] = cap;
        }
      }
    });

    if (shouldExit) {
      return this.getEnvelope();
    }

    if (timerChanged) {
      this.broadcastBanner(
        "TIME_OVER",
        "TIME OVER · 막판 정산 대기",
        "종료 시각 이전에 시작된 매치는 완료 시 자동 합산됩니다.",
      );
      this.broadcastState();
    }

    const captainNames = Object.values(captainsByTeam);
    if (captainNames.length === 0) {
      return this.getEnvelope();
    }

    let playersMap: Awaited<ReturnType<IPubgClient["getPlayersByNames"]>>;
    try {
      playersMap = await this.pubgClient.getPlayersByNames(this.state.shard, captainNames);
      this.pubgClient.lastPollAt = this.nowFn().toISOString();
      this.pubgClient.lastError = null;
      if (this.apiKeyStatus === "loaded") {
        this.apiKeyStatus = "valid";
      }
    } catch (err) {
      if (err instanceof PubgAuthError) {
        this.apiKeyStatus = "invalid";
        this.pubgClient.lastError = "401 Unauthorized: PUBG API 키가 만료되었거나 잘못되었습니다.";
        this.broadcastState();
        return this.getEnvelope();
      }
      if (err instanceof PubgRateLimitError || err instanceof PubgApiError) {
        this.pubgClient.lastError = err.message;
        this.broadcastState();
        return this.getEnvelope();
      }
      this.pubgClient.lastError = err instanceof Error ? err.message : String(err);
      this.broadcastState();
      return this.getEnvelope();
    }

    const newBanners: Array<[string, string, string, TeamId]> = [];
    let stateDirty = false;

    for (const [tid, capName] of Object.entries(captainsByTeam) as Array<[TeamId, string]>) {
      const playerInfo = playersMap[capName.toLowerCase()];
      if (!playerInfo) continue;

      let candidateIds: string[] = [];
      let sessionStartStr: string | null | undefined = null;
      let deadlineStr: string | null | undefined = null;
      let expectedMode = this.state.game_mode;
      let rulesSnapshot = this.state.rules;
      let trackDeathsSnapshot = false;
      let capAccId: string | null | undefined = null;

      await this.withLock(() => {
        const team = this.state.teams[tid];
        if (!team.captain_account_id) {
          team.captain_account_id = playerInfo.account_id;
          team.captain_verified = true;
          team.captain_name = playerInfo.name;
          stateDirty = true;
        }
        const seenIds = new Set(this.state.seen_match_ids[tid] ?? []);
        candidateIds = playerInfo.match_ids.slice(0, 3).filter((mid) => !seenIds.has(mid));
        sessionStartStr = this.state.session_start_time;
        deadlineStr = this.state.deadline;
        expectedMode = this.state.game_mode;
        rulesSnapshot = structuredClone(this.state.rules);
        trackDeathsSnapshot =
          this.state.overlay_options.show_detail_stats && this.state.overlay_options.show_deaths;
        capAccId = team.captain_account_id;
      });

      if (candidateIds.length === 0 || !sessionStartStr || !deadlineStr) {
        continue;
      }

      const sessionStart = parseUtcIso(sessionStartStr);
      const deadline = parseUtcIso(deadlineStr);

      for (const matchId of [...candidateIds].reverse()) {
        let matchJson: Record<string, unknown>;
        try {
          matchJson = await this.pubgClient.getMatch(this.state.shard, matchId);
        } catch (err) {
          if (err instanceof PubgApiError) {
            this.pubgClient.lastError = err.message;
          }
          continue;
        }

        const parsed = extractCaptainRosterFromMatch(matchJson, capAccId, capName);
        if (!parsed) {
          await this.withLock(() => {
            if (!this.state.seen_match_ids[tid]) this.state.seen_match_ids[tid] = [];
            this.state.seen_match_ids[tid].push(matchId);
            this.logIgnoredMatch(tid, matchId, "ROSTER_NOT_FOUND", null);
            stateDirty = true;
          });
          continue;
        }

        const [withinWindow, windowReason] = isMatchWithinTimeWindow(
          parsed.created_at,
          sessionStart,
          deadline,
        );
        if (!withinWindow) {
          await this.withLock(() => {
            if (!this.state.seen_match_ids[tid]) this.state.seen_match_ids[tid] = [];
            this.state.seen_match_ids[tid].push(matchId);
            this.logIgnoredMatch(tid, matchId, windowReason, parsed.created_at.toISOString());
            stateDirty = true;
          });
          continue;
        }

        if (!isGameModeCompatible(parsed.game_mode, expectedMode)) {
          await this.withLock(() => {
            if (!this.state.seen_match_ids[tid]) this.state.seen_match_ids[tid] = [];
            this.state.seen_match_ids[tid].push(matchId);
            this.logIgnoredMatch(
              tid,
              matchId,
              `MODE_MISMATCH (${parsed.game_mode})`,
              parsed.created_at.toISOString(),
            );
            stateDirty = true;
          });
          continue;
        }

        let rosterLockEnabledNow = true;
        let rosterLockedNow = false;
        let lockedRosterSnapshot = [] as TeamState["locked_roster"];
        await this.withLock(() => {
          const team = this.state.teams[tid];
          rosterLockEnabledNow = team.roster_lock_enabled;
          rosterLockedNow = team.roster_locked;
          lockedRosterSnapshot = [...team.locked_roster];
        });

        if (
          rosterLockEnabledNow &&
          rosterLockedNow &&
          !matchesLockedRoster(lockedRosterSnapshot, parsed.roster_members)
        ) {
          await this.withLock(() => {
            if (!this.state.seen_match_ids[tid]) this.state.seen_match_ids[tid] = [];
            this.state.seen_match_ids[tid].push(matchId);
            this.logIgnoredMatch(
              tid,
              matchId,
              "ROSTER_MISMATCH (솔로/타 로스터)",
              parsed.created_at.toISOString(),
            );
            stateDirty = true;
          });
          continue;
        }

        let deaths = 0;
        let survivorsCount = 0;
        let botKills = 0;
        let enemyKillers: string[] = [];
        let deathsByPlayer: Record<string, number> = {};
        let telemetryUsed = false;

        if (
          parsed.telemetry_url &&
          requiresTelemetryForScoring(rulesSnapshot, parsed.rank, trackDeathsSnapshot)
        ) {
          try {
            const events = await this.pubgClient.getTelemetry(parsed.telemetry_url);
            const rosterIds = new Set(parsed.roster_members.map((m) => m.account_id));
            const analysis = analyzeTelemetry(events, rosterIds);
            deaths = analysis.deaths;
            survivorsCount = analysis.survivors_count;
            botKills = analysis.bot_kills;
            enemyKillers = analysis.enemy_killers;
            deathsByPlayer = analysis.deaths_by_player;
            telemetryUsed = true;
          } catch (err) {
            this.pubgClient.lastError = `텔레메트리 조회 실패: ${err instanceof Error ? err.message : String(err)}`;
          }
        }

        const breakdown = calculateScore(
          rulesSnapshot,
          parsed.map_code,
          parsed.rank,
          parsed.total_kills,
          deaths,
          survivorsCount,
          botKills,
        );

        await this.withLock(() => {
          const team = this.state.teams[tid];
          if ((this.state.seen_match_ids[tid] ?? []).includes(matchId)) {
            return;
          }
          let lockedOnThis = false;
          if (team.roster_lock_enabled) {
            if (!team.roster_locked) {
              team.locked_roster = [...parsed.roster_members];
              team.roster_locked = true;
              lockedOnThis = true;
              if (Object.keys(team.player_display_names).length > 0) {
                team.player_display_names = BrowserSessionManager.normalizePlayerDisplayNames(
                  team,
                  team.player_display_names,
                );
              }
            } else if (!matchesLockedRoster(team.locked_roster, parsed.roster_members)) {
              if (!this.state.seen_match_ids[tid]) this.state.seen_match_ids[tid] = [];
              this.state.seen_match_ids[tid].push(matchId);
              this.logIgnoredMatch(
                tid,
                matchId,
                "ROSTER_MISMATCH",
                parsed.created_at.toISOString(),
              );
              stateDirty = true;
              return;
            }
          }

          const playerStats: PlayerStat[] = parsed.roster_members.map((m) => ({
            account_id: m.account_id,
            name: m.name,
            kills: parsed.kills_by_player[m.account_id] ?? 0,
            deaths: deathsByPlayer[m.account_id] ?? 0,
          }));

          this.state.matches.push({
            record_id: generateShortId(12),
            match_id: matchId,
            team_id: tid,
            map_code: parsed.map_code,
            map_label: parsed.map_label,
            created_at: parsed.created_at.toISOString(),
            settled_at: this.nowFn().toISOString(),
            rank: parsed.rank,
            status: "VALID",
            breakdown,
            roster_members: parsed.roster_members,
            player_stats: playerStats,
            enemy_killers: enemyKillers,
            telemetry_url: parsed.telemetry_url,
            telemetry_used: telemetryUsed,
            is_manual: false,
            locked_roster_on_this_match: lockedOnThis,
          });
          if (!this.state.seen_match_ids[tid]) this.state.seen_match_ids[tid] = [];
          this.state.seen_match_ids[tid].push(matchId);
          this.recomputeTeamTotals();
          if (!team.roster_lock_enabled && Object.keys(team.player_display_names).length > 0) {
            team.player_display_names = BrowserSessionManager.normalizePlayerDisplayNames(
              team,
              team.player_display_names,
            );
          }
          stateDirty = true;
          newBanners.push([
            "MATCH_ADDED",
            `${getEffectiveTeamDisplayName(team)} · ${parsed.map_label} #${parsed.rank}`,
            `${parsed.total_kills}킬 · +${breakdown.total_score}점`,
            tid,
          ]);
        });
      }
    }

    if (stateDirty) {
      await this.withLock(() => {
        this.persistState();
      });
    }
    this.broadcastState();
    for (const [kind, title, detail, bTid] of newBanners) {
      this.broadcastBanner(kind, title, detail, bTid);
    }
    return this.getEnvelope();
  }

  // --- Match Exception & Manual Controls ---

  private findMatch(recordId: string) {
    const found = this.state.matches.find((m) => m.record_id === recordId);
    if (!found) {
      throw new Error(`Match record '${recordId}' not found.`);
    }
    return found;
  }

  async voidCheaterMatch(recordId: string): Promise<StateEnvelope> {
    let teamName = "";
    let mapLabel = "";
    let rank = 0;
    let totalScore = 0;
    let teamId: TeamId = "A";

    await this.withLock(() => {
      const match = this.findMatch(recordId);
      match.status = "VOID_CHEATER";
      this.recomputeTeamTotals();
      this.persistState();
      teamId = match.team_id;
      teamName = getEffectiveTeamDisplayName(this.state.teams[match.team_id]);
      mapLabel = match.map_label;
      rank = match.rank;
      totalScore = match.breakdown.total_score;
    });

    this.broadcastBanner(
      "MATCH_VOIDED",
      "MATCH VOIDED · 핵 사망 무효 처리",
      `${teamName} ${mapLabel} #${rank} (${totalScore}점 차감)`,
      teamId,
    );
    this.broadcastState();
    return this.getEnvelope();
  }

  async toggleExcludeMatch(recordId: string): Promise<StateEnvelope> {
    await this.withLock(() => {
      const match = this.findMatch(recordId);
      match.status = match.status === "VALID" ? "EXCLUDED" : "VALID";
      this.recomputeTeamTotals();
      this.persistState();
    });
    this.broadcastState();
    return this.getEnvelope();
  }

  async excludeMatchAndUnlockRoster(recordId: string): Promise<StateEnvelope> {
    await this.withLock(() => {
      const match = this.findMatch(recordId);
      match.status = "EXCLUDED";
      const team = this.state.teams[match.team_id];
      team.roster_locked = false;
      team.locked_roster = [];
      this.recomputeTeamTotals();
      this.persistState();
    });
    this.broadcastState();
    return this.getEnvelope();
  }

  async fetchMatchKillers(recordId: string): Promise<StateEnvelope> {
    let telemetryUrl: string | null | undefined = null;
    let rosterIds = new Set<string>();

    await this.withLock(() => {
      const match = this.findMatch(recordId);
      telemetryUrl = match.telemetry_url;
      rosterIds = new Set(match.roster_members.map((m) => m.account_id));
    });

    if (!telemetryUrl) {
      throw new PubgApiError("해당 매치에 Telemetry URL이 없습니다.", 400);
    }

    const events = await this.pubgClient.getTelemetry(telemetryUrl);
    const analysis = analyzeTelemetry(events, rosterIds);

    await this.withLock(() => {
      const match = this.findMatch(recordId);
      match.enemy_killers = analysis.enemy_killers;
      match.telemetry_used = true;
      match.breakdown = calculateScore(
        this.state.rules,
        match.map_code,
        match.rank,
        match.breakdown.kills,
        analysis.deaths,
        analysis.survivors_count,
        analysis.bot_kills,
      );
      this.recomputeTeamTotals();
      this.persistState();
    });

    this.broadcastState();
    return this.getEnvelope();
  }

  async adjustScore(teamId: TeamId, delta: number, reason = ""): Promise<StateEnvelope> {
    await this.withLock(() => {
      const team = this.state.teams[teamId];
      team.manual_score_adjustment = round2(team.manual_score_adjustment + delta);
      this.state.adjustments.unshift({
        id: generateShortId(10),
        team_id: teamId,
        delta,
        reason: reason.trim() || "수동 점수 보정",
        created_at: this.nowFn().toISOString(),
      });
      if (this.state.adjustments.length > 50) {
        this.state.adjustments.length = 50;
      }
      this.recomputeTeamTotals();
      this.persistState();
    });
    this.broadcastState();
    return this.getEnvelope();
  }

  async addManualMatch(payload: ManualMatchPayload): Promise<StateEnvelope> {
    let teamName = "";
    let mapLabel = "";
    let rank = payload.rank;
    let totalScore = 0;

    await this.withLock(() => {
      const normMap = normalizeMapCode(payload.map_code);
      const breakdown = calculateScore(
        this.state.rules,
        normMap,
        payload.rank,
        payload.kills,
        payload.deaths,
        payload.survivors_count,
        payload.bot_kills ?? 0,
      );
      const nowIso = this.nowFn().toISOString();
      mapLabel = getMapLabel(normMap);
      totalScore = breakdown.total_score;
      const team = this.state.teams[payload.team_id];
      teamName = getEffectiveTeamDisplayName(team);

      this.state.matches.push({
        record_id: generateShortId(12),
        match_id: `manual-${generateShortId(8)}`,
        team_id: payload.team_id,
        map_code: normMap,
        map_label: mapLabel,
        created_at: nowIso,
        settled_at: nowIso,
        rank: payload.rank,
        status: "VALID",
        breakdown,
        roster_members: [...team.locked_roster],
        player_stats: [],
        enemy_killers: [],
        telemetry_url: null,
        telemetry_used: false,
        is_manual: true,
        locked_roster_on_this_match: false,
        note: payload.note ?? null,
      });
      this.recomputeTeamTotals();
      this.persistState();
    });

    this.broadcastBanner(
      "MATCH_ADDED",
      `${teamName} 수동 입력 · ${mapLabel} #${rank}`,
      `${payload.kills}킬 · +${totalScore}점`,
      payload.team_id,
    );
    this.broadcastState();
    return this.getEnvelope();
  }
}
