import { useCallback, useEffect, useRef, useState } from "react";
import { DemoPubgApiClient, seedDemoSession } from "../engine/demoClient";
import { getMapCatalog } from "../engine/maps";
import { BrowserSessionManager, type SessionStreamEvent } from "../engine/sessionManager";
import {
  ControlSyncHost,
  OverlaySyncClient,
  type SyncStatusInfo,
} from "../engine/syncTransport";
import type {
  BannerEvent,
  GameMode,
  MapInfo,
  OverlayOptions,
  RuleConfig,
  RulePreset,
  Shard,
  StateEnvelope,
  TeamId,
  TeamState,
} from "../types";

// --- Singleton Session Controller (Live + Isolated Demo) ---

let liveManager: BrowserSessionManager | null = null;
let liveStartupPromise: Promise<BrowserSessionManager> | null = null;

let demoManager: BrowserSessionManager | null = null;
let demoClient: DemoPubgApiClient | null = null;
let isDemoActive = false;

const activeManagerListeners = new Set<(mgr: BrowserSessionManager) => void>();

function notifyManagerChanged(mgr: BrowserSessionManager) {
  for (const listener of activeManagerListeners) {
    try {
      listener(mgr);
    } catch {
      // ignore listener errors
    }
  }
}

async function ensureLiveManager(): Promise<BrowserSessionManager> {
  if (liveManager) return liveManager;
  if (!liveStartupPromise) {
    const mgr = new BrowserSessionManager({ demoMode: false, persistEnabled: true });
    liveStartupPromise = mgr.startup().then(() => {
      liveManager = mgr;
      return mgr;
    });
  }
  return liveStartupPromise;
}

async function getActiveManager(): Promise<BrowserSessionManager> {
  if (isDemoActive && demoManager) {
    return demoManager;
  }
  return ensureLiveManager();
}

async function enterDemoModeInternal(): Promise<StateEnvelope> {
  if (isDemoActive && demoManager) {
    return demoManager.getEnvelope();
  }
  // Pause live polling while testing in demo mode so background API calls don't run
  if (liveManager) {
    await liveManager.shutdown();
    liveManager = null;
    liveStartupPromise = null;
  }
  const client = new DemoPubgApiClient();
  const mgr = new BrowserSessionManager({
    pubgClient: client,
    demoMode: true,
    persistEnabled: false,
  });
  await mgr.startup();
  await seedDemoSession(mgr, client);
  demoClient = client;
  demoManager = mgr;
  isDemoActive = true;
  notifyManagerChanged(mgr);
  return mgr.getEnvelope();
}

async function exitDemoModeInternal(): Promise<StateEnvelope> {
  if (demoManager) {
    await demoManager.shutdown();
    demoManager = null;
  }
  demoClient = null;
  isDemoActive = false;
  const mgr = await ensureLiveManager();
  notifyManagerChanged(mgr);
  return mgr.getEnvelope();
}

export const api = {
  getState: async (): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.getEnvelope();
  },
  getMaps: async (): Promise<MapInfo[]> => getMapCatalog(),
  getPresets: async (): Promise<RulePreset[]> => {
    const mgr = await getActiveManager();
    return [...mgr.listPresets()];
  },
  createPreset: async (name: string, rules: RuleConfig): Promise<RulePreset[]> => {
    const mgr = await getActiveManager();
    return [...(await mgr.createPreset(name, rules))];
  },
  deletePreset: async (presetId: string): Promise<RulePreset[]> => {
    const mgr = await getActiveManager();
    return [...(await mgr.deletePreset(presetId))];
  },
  importPresets: async (rawJson: string): Promise<RulePreset[]> => {
    const mgr = await getActiveManager();
    return [...(await mgr.importPresets(rawJson))];
  },
  submitApiKey: async (apiKey: string, shard: Shard): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.setAndValidateApiKey(apiKey, shard);
  },
  clearApiKey: async (): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.clearApiKey();
  },
  updateTeam: async (
    teamId: TeamId,
    payload: {
      captain_name?: string;
      display_name?: string;
      player_display_names?: Record<string, string>;
      roster_lock_enabled?: boolean;
    },
  ): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.updateTeam(teamId, payload);
  },
  verifyCaptains: async (): Promise<{
    results: Record<
      string,
      { verified: boolean; reason?: string; account_id?: string; name?: string }
    >;
    envelope: StateEnvelope;
  }> => {
    const mgr = await getActiveManager();
    return mgr.verifyCaptains();
  },
  unlockRoster: async (teamId: TeamId): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.unlockTeamRoster(teamId);
  },
  adjustScore: async (teamId: TeamId, delta: number, reason: string): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.adjustScore(teamId, delta, reason);
  },
  updateRules: async (rules: RuleConfig): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.updateRules(rules);
  },
  updateOverlayOptions: async (options: OverlayOptions): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.updateOverlayOptions(options);
  },
  updateSessionConfig: async (payload: {
    shard: Shard;
    game_mode: GameMode;
    duration_minutes: number;
    poll_interval_seconds: number;
  }): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.updateSessionConfig(payload);
  },
  startSession: async (): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.startSession();
  },
  pauseSession: async (): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.pauseSession();
  },
  resumeSession: async (): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.resumeSession();
  },
  extendTimer: async (minutes: number): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.extendTimer(minutes);
  },
  pollNow: async (): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.pollOnce();
  },
  finalizeSession: async (): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.finalizeSession();
  },
  resetSession: async (keepTeams = true, keepRules = true): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.resetSession(keepTeams, keepRules);
  },
  addManualMatch: async (payload: {
    team_id: TeamId;
    map_code: string;
    rank: number;
    kills: number;
    bot_kills?: number;
    deaths: number;
    survivors_count: number;
    note?: string;
  }): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.addManualMatch(payload);
  },
  voidCheaterMatch: async (recordId: string): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.voidCheaterMatch(recordId);
  },
  toggleExcludeMatch: async (recordId: string): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.toggleExcludeMatch(recordId);
  },
  excludeAndUnlockMatch: async (recordId: string): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.excludeMatchAndUnlockRoster(recordId);
  },
  fetchMatchKillers: async (recordId: string): Promise<StateEnvelope> => {
    const mgr = await getActiveManager();
    return mgr.fetchMatchKillers(recordId);
  },
  enterDemoMode: enterDemoModeInternal,
  exitDemoMode: exitDemoModeInternal,
  demoNextMatch: async (): Promise<StateEnvelope> => {
    if (!isDemoActive || !demoManager || !demoClient) {
      throw new Error("데모 모드에서만 사용할 수 있습니다.");
    }
    if (demoManager.state.status !== "RUNNING" && demoManager.state.status !== "TIME_OVER") {
      throw new Error("먼저 '킬내기 시작'을 눌러 세션을 시작하세요.");
    }
    demoClient.enqueueNextMatch(demoManager.nowFn().toISOString());
    return demoManager.pollOnce();
  },
  demoRecalculate: async (): Promise<StateEnvelope> => {
    if (!isDemoActive || !demoManager) {
      throw new Error("데모 모드에서만 사용할 수 있습니다.");
    }
    return demoManager.recalculateExistingMatches();
  },
};

export function getEffectiveTeamName(team: TeamState): string {
  if (team.display_name.trim()) return team.display_name.trim();
  if (team.captain_name.trim()) return team.captain_name.trim();
  return `${team.team_id}팀`;
}

export function getEffectivePlayerName(
  team: TeamState | undefined,
  player: { account_id?: string; name: string },
  useCustomNames = true,
): string {
  if (!useCustomNames || !team?.player_display_names) return player.name;
  const aliases = team.player_display_names;
  if (player.account_id) {
    const byId = aliases[player.account_id]?.trim();
    if (byId) return byId;
  }
  const byExact = aliases[player.name]?.trim();
  if (byExact) return byExact;
  const lowered = player.name.trim().toLowerCase();
  if (lowered) {
    for (const [k, v] of Object.entries(aliases)) {
      if (k.trim().toLowerCase() === lowered) {
        const cleaned = v.trim();
        if (cleaned) return cleaned;
      }
    }
  }
  return player.name;
}

export function formatScore(val: number): string {
  return Number.isInteger(val) ? String(val) : val.toFixed(1);
}

export function doesTop10AffectScore(rules: RuleConfig): boolean {
  const hasTop10Bonus = rules.enable_top10_bonus && rules.top10_bonus_points !== 0;
  const hasTop10Exempt =
    rules.enable_death_penalty &&
    rules.death_penalty_points !== 0 &&
    rules.top10_exempts_death_penalty;
  return hasTop10Bonus || hasTop10Exempt;
}

export function formatCountdown(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = clamped % 60;
  return [h, m, s].map((n) => String(n).padStart(2, "0")).join(":");
}

function useCountdownTimer(envelope: StateEnvelope | null, clockOffsetMsRef: { current: number }) {
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  useEffect(() => {
    if (!envelope) return;

    const computeRemaining = () => {
      const s = envelope.session;
      if (s.status === "IDLE") {
        setRemainingSeconds(s.duration_minutes * 60);
        return;
      }
      if (s.status === "PAUSED") {
        setRemainingSeconds(Math.max(0, s.paused_remaining_seconds ?? 0));
        return;
      }
      if (s.status === "TIME_OVER" || s.status === "FINALIZED") {
        setRemainingSeconds(0);
        return;
      }
      if (s.deadline) {
        const deadlineMs = Date.parse(s.deadline);
        const nowServerMs = Date.now() + clockOffsetMsRef.current;
        setRemainingSeconds(Math.max(0, (deadlineMs - nowServerMs) / 1000));
      }
    };

    computeRemaining();
    const interval = window.setInterval(computeRemaining, 500);
    return () => window.clearInterval(interval);
  }, [envelope, clockOffsetMsRef]);

  return remainingSeconds;
}

export function useControlSession() {
  const [envelope, setEnvelopeState] = useState<StateEnvelope | null>(null);
  const [banner, setBanner] = useState<BannerEvent | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatusInfo>(() => ({
    roomId: "",
    p2pState: "connecting",
    peerCount: 0,
    localSyncActive: false,
    lastError: null,
  }));
  const clockOffsetMsRef = useRef<number>(0);
  const bannerTimerRef = useRef<number | null>(null);
  const hostRef = useRef<ControlSyncHost | null>(null);

  const applyEnvelope = useCallback((next: StateEnvelope) => {
    const serverMs = Date.parse(next.server_time);
    if (!Number.isNaN(serverMs)) {
      clockOffsetMsRef.current = serverMs - Date.now();
    }
    setEnvelopeState(next);
    hostRef.current?.publishState(next);
  }, []);

  useEffect(() => {
    let active = true;
    const host = new ControlSyncHost();
    hostRef.current = host;
    const unsubStatus = host.onStatusChange((status) => {
      if (active) setSyncStatus(status);
    });

    let unsubMgr: (() => void) | null = null;

    const attachManager = (mgr: BrowserSessionManager) => {
      unsubMgr?.();
      const env = mgr.getEnvelope();
      if (active) {
        applyEnvelope(env);
      }
      unsubMgr = mgr.subscribe((evt: SessionStreamEvent) => {
        if (!active) return;
        if (evt.type === "state") {
          applyEnvelope(evt.envelope);
        } else if (evt.type === "banner") {
          setBanner(evt.banner);
          host.publishBanner(evt.banner);
          if (bannerTimerRef.current !== null) {
            window.clearTimeout(bannerTimerRef.current);
          }
          bannerTimerRef.current = window.setTimeout(() => {
            setBanner(null);
          }, 6000);
        }
      });
    };

    const handleManagerSwap = (nextMgr: BrowserSessionManager) => {
      if (active) attachManager(nextMgr);
    };
    activeManagerListeners.add(handleManagerSwap);

    void getActiveManager().then(async (mgr) => {
      if (!active) return;
      const initial = mgr.getEnvelope();
      await host.start(initial);
      if (active) {
        attachManager(mgr);
      }
    });

    return () => {
      active = false;
      activeManagerListeners.delete(handleManagerSwap);
      unsubMgr?.();
      unsubStatus();
      host.stop();
      hostRef.current = null;
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
      }
    };
  }, [applyEnvelope]);

  const regenerateRoomId = useCallback(async () => {
    if (!hostRef.current) return "";
    return hostRef.current.regenerateRoomId();
  }, []);

  const remainingSeconds = useCountdownTimer(envelope, clockOffsetMsRef);
  const connected = syncStatus.localSyncActive || syncStatus.p2pState === "ready";

  return {
    envelope,
    setEnvelope: applyEnvelope,
    connected,
    syncStatus,
    banner,
    clearBanner: () => setBanner(null),
    remainingSeconds,
    regenerateRoomId,
  };
}

export function useOverlaySession(roomId?: string | null) {
  const [envelope, setEnvelopeState] = useState<StateEnvelope | null>(null);
  const [connected, setConnected] = useState(false);
  const [banner, setBanner] = useState<BannerEvent | null>(null);
  const clockOffsetMsRef = useRef<number>(0);
  const bannerTimerRef = useRef<number | null>(null);

  const applyEnvelope = useCallback((next: StateEnvelope) => {
    const serverMs = Date.parse(next.server_time);
    if (!Number.isNaN(serverMs)) {
      clockOffsetMsRef.current = serverMs - Date.now();
    }
    setEnvelopeState(next);
  }, []);

  useEffect(() => {
    let active = true;
    const client = new OverlaySyncClient(roomId, {
      onState: (next) => {
        if (active) applyEnvelope(next);
      },
      onBanner: (nextBanner) => {
        if (!active) return;
        setBanner(nextBanner);
        if (bannerTimerRef.current !== null) {
          window.clearTimeout(bannerTimerRef.current);
        }
        bannerTimerRef.current = window.setTimeout(() => {
          setBanner(null);
        }, 6000);
      },
      onConnectionChange: (isConn) => {
        if (active) setConnected(isConn);
      },
    });

    void client.start();

    return () => {
      active = false;
      client.stop();
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
      }
    };
  }, [roomId, applyEnvelope]);

  const remainingSeconds = useCountdownTimer(envelope, clockOffsetMsRef);

  return {
    envelope,
    setEnvelope: applyEnvelope,
    connected,
    banner,
    clearBanner: () => setBanner(null),
    remainingSeconds,
  };
}

/** Compatibility hook kept for callers importing `useSessionStream`. */
export function useSessionStream() {
  return useControlSession();
}
