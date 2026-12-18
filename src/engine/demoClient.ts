import type { RateLimitStatus } from "../types/index.ts";
import { createDefaultOverlayOptions, createDefaultRuleConfig } from "./defaults.ts";
import {
  PubgAuthError,
  PubgNotFoundError,
  type IPubgClient,
  type PlayerLookupInfo,
} from "./pubgClient.ts";
import { parseUtcIso } from "./rosterTracker.ts";
import type { BrowserSessionManager } from "./sessionManager.ts";

export const TEAM_A_PLAYERS: ReadonlyArray<readonly [string, string]> = [
  ["acc-a1", "AlphaLead"],
  ["acc-a2", "AlphaSniper"],
  ["acc-a3", "AlphaScout"],
  ["acc-a4", "AlphaSupport"],
];

export const TEAM_B_PLAYERS: ReadonlyArray<readonly [string, string]> = [
  ["acc-b1", "BravoLead"],
  ["acc-b2", "BravoEntry"],
  ["acc-b3", "BravoMarksman"],
  ["acc-b4", "BravoMedic"],
];

interface DemoTeamTemplate {
  rank: number;
  kills: readonly [number, number, number, number];
  deaths: readonly [number, number, number, number];
  botKills?: readonly [number, number, number, number];
  groggyIndices?: readonly number[];
  enemyKillers?: readonly string[];
}

interface DemoMatchTemplate {
  mapCode: string;
  teamA: DemoTeamTemplate;
  teamB: DemoTeamTemplate;
}

const DEMO_MATCH_TEMPLATES: readonly DemoMatchTemplate[] = [
  {
    mapCode: "Baltic_Main",
    teamA: {
      rank: 1,
      kills: [4, 3, 3, 1],
      deaths: [0, 0, 0, 1],
      botKills: [2, 2, 1, 0],
      groggyIndices: [2],
      enemyKillers: ["SnipeGod_KR"],
    },
    teamB: {
      rank: 3,
      kills: [3, 2, 1, 1],
      deaths: [1, 1, 1, 1],
      botKills: [1, 1, 0, 0],
      enemyKillers: ["AlphaLead", "AlphaSniper"],
    },
  },
  {
    mapCode: "Desert_Main",
    teamA: {
      rank: 4,
      kills: [2, 2, 1, 1],
      deaths: [1, 1, 1, 1],
      botKills: [1, 0, 0, 0],
      enemyKillers: ["DesertFox99", "SanhokKing"],
    },
    teamB: {
      rank: 2,
      kills: [4, 2, 2, 1],
      deaths: [1, 1, 1, 1],
      botKills: [1, 1, 0, 0],
      enemyKillers: ["FinalZonePro"],
    },
  },
  {
    mapCode: "Savage_Main",
    teamA: {
      rank: 12,
      kills: [2, 1, 1, 0],
      deaths: [1, 1, 1, 1],
      botKills: [1, 1, 0, 0],
      enemyKillers: ["HotDropper", "BootcampBoss"],
    },
    teamB: {
      rank: 1,
      kills: [4, 3, 2, 1],
      deaths: [0, 0, 0, 1],
      botKills: [2, 2, 1, 1],
      groggyIndices: [],
      enemyKillers: ["BushCamper"],
    },
  },
  {
    mapCode: "Tiger_Main",
    teamA: {
      rank: 2,
      kills: [3, 2, 2, 1],
      deaths: [1, 1, 1, 1],
      enemyKillers: ["TaegoAce"],
    },
    teamB: {
      rank: 8,
      kills: [2, 1, 1, 1],
      deaths: [1, 1, 1, 1],
      enemyKillers: ["TerminalSquad", "PalaceSniper"],
    },
  },
  {
    mapCode: "DihorOtok_Main",
    teamA: {
      rank: 1,
      kills: [3, 3, 2, 1],
      deaths: [0, 0, 0, 0],
      groggyIndices: [],
      enemyKillers: [],
    },
    teamB: {
      rank: 14,
      kills: [1, 1, 1, 0],
      deaths: [1, 1, 1, 1],
      enemyKillers: ["VikendiBear"],
    },
  },
];

function buildMatchJson(
  matchId: string,
  mapCode: string,
  createdAtIso: string,
  rosters: Array<[number, Array<[string, string, number]>]>,
  telemetryUrl: string,
): Record<string, unknown> {
  const assetId = `asset-${matchId}`;
  const included: Array<Record<string, unknown>> = [
    {
      type: "asset",
      id: assetId,
      attributes: { name: "telemetry", URL: telemetryUrl },
    },
  ];

  rosters.forEach(([rank, players], rosterIdx) => {
    const rIdx = rosterIdx + 1;
    const participantRefs: Array<{ type: string; id: string }> = [];
    players.forEach(([accId, name, kills], playerIdx) => {
      const pIdx = playerIdx + 1;
      const pid = `part-${matchId}-${rIdx}-${pIdx}`;
      participantRefs.push({ type: "participant", id: pid });
      included.push({
        type: "participant",
        id: pid,
        attributes: {
          stats: {
            playerId: accId,
            name,
            kills,
            teamKills: 0,
          },
        },
      });
    });

    included.push({
      type: "roster",
      id: `roster-${matchId}-${rIdx}`,
      attributes: { stats: { rank, teamId: rIdx } },
      relationships: { participants: { data: participantRefs } },
    });
  });

  return {
    data: {
      type: "match",
      id: matchId,
      attributes: {
        mapName: mapCode,
        gameMode: "squad-fpp",
        createdAt: createdAtIso,
      },
      relationships: { assets: { data: [{ type: "asset", id: assetId }] } },
    },
    included,
  };
}

function buildTelemetryEvents(
  createdAtIso: string,
  teamA: DemoTeamTemplate,
  teamB: DemoTeamTemplate,
): Array<Record<string, unknown>> {
  const baseMs = parseUtcIso(createdAtIso).getTime();
  const events: Array<Record<string, unknown>> = [];
  const charactersEnd: Array<Record<string, unknown>> = [];
  let offsetSec = 60;

  for (const [players, tmpl] of [
    [TEAM_A_PLAYERS, teamA] as const,
    [TEAM_B_PLAYERS, teamB] as const,
  ]) {
    const killers =
      tmpl.enemyKillers && tmpl.enemyKillers.length > 0 ? tmpl.enemyKillers : ["EnemyPlayer"];
    let killerIdx = 0;

    players.forEach(([accId, name], idx) => {
      const botKillCount = tmpl.botKills?.[idx] ?? 0;
      for (let b = 0; b < botKillCount; b++) {
        offsetSec += 5;
        events.push({
          _T: "LogPlayerKillV2",
          _D: new Date(baseMs + offsetSec * 1000).toISOString(),
          victim: {
            accountId: `ai.bot-${accId}-${b + 1}`,
            name: `Bot_${idx + 1}_${b + 1}`,
            health: 0,
          },
          killer: {
            accountId: accId,
            name,
            health: 100,
          },
        });
      }

      const deathCount = tmpl.deaths[idx];
      for (let d = 0; d < deathCount; d++) {
        offsetSec += 15;
        const kName = killers[killerIdx % killers.length];
        killerIdx += 1;
        events.push({
          _T: "LogPlayerKillV2",
          _D: new Date(baseMs + offsetSec * 1000).toISOString(),
          victim: { accountId: accId, name, health: 0 },
          killer: {
            accountId: `enemy-${kName.toLowerCase()}`,
            name: kName,
            health: 100,
          },
        });
      }

      const isDead = deathCount > 0;
      const isGroggy = !isDead && Boolean(tmpl.groggyIndices?.includes(idx));
      if (isGroggy) {
        offsetSec += 10;
        events.push({
          _T: "LogPlayerMakeGroggy",
          _D: new Date(baseMs + offsetSec * 1000).toISOString(),
          victim: { accountId: accId, name, health: 0 },
        });
      }

      const health = isDead || isGroggy ? 0.0 : 100.0;
      charactersEnd.push({
        character: {
          accountId: accId,
          name,
          health,
          isGroggy,
        },
        isGroggy,
      });
    });
  }

  events.push({
    _T: "LogMatchEnd",
    _D: new Date(baseMs + (offsetSec + 30) * 1000).toISOString(),
    characters: charactersEnd,
  });

  return events;
}

export class DemoPubgApiClient implements IPubgClient {
  private apiKey: string | null = "demo-local-key-0000";
  readonly players: Record<string, PlayerLookupInfo> = {
    alphalead: { account_id: "acc-a1", name: "AlphaLead", match_ids: [] },
    bravolead: { account_id: "acc-b1", name: "BravoLead", match_ids: [] },
  };
  readonly matches = new Map<string, Record<string, unknown>>();
  readonly telemetries = new Map<string, Array<Record<string, unknown>>>();
  private matchSeq = 0;

  lastPollAt: string | null = null;
  pollingActive = false;
  lastError: string | null = null;

  setApiKey(apiKey: string | null): void {
    this.apiKey = apiKey ? apiKey.trim() || null : null;
  }

  get hasApiKey(): boolean {
    return Boolean(this.apiKey);
  }

  async close(): Promise<void> {
    return;
  }

  async validateApiKey(apiKey: string, _shard = "steam"): Promise<boolean> {
    if (!apiKey.trim()) {
      throw new PubgAuthError("401 Unauthorized: API 키가 비어 있습니다.", 401);
    }
    return true;
  }

  async getPlayersByNames(
    _shard: string,
    names: string[],
  ): Promise<Record<string, PlayerLookupInfo>> {
    if (!this.apiKey) {
      throw new PubgAuthError("401 Unauthorized", 401);
    }
    const out: Record<string, PlayerLookupInfo> = {};
    for (const rawName of names) {
      const lowered = rawName.trim().toLowerCase();
      const info = this.players[lowered];
      if (info) {
        out[lowered] = {
          account_id: info.account_id,
          name: info.name,
          match_ids: [...info.match_ids],
        };
      }
    }
    return out;
  }

  async getMatch(_shard: string, matchId: string): Promise<Record<string, unknown>> {
    const match = this.matches.get(matchId);
    if (!match) {
      throw new PubgNotFoundError(`Match '${matchId}' not found`, 404);
    }
    return match;
  }

  async getTelemetry(telemetryUrl: string): Promise<Array<Record<string, unknown>>> {
    return this.telemetries.get(telemetryUrl) ?? [];
  }

  getRateLimitStatus(): RateLimitStatus {
    return {
      limit: 10,
      remaining: 10,
      reset_at: null,
      recent_requests_60s: 0,
      last_poll_at: this.lastPollAt,
      polling_active: this.pollingActive,
      last_error: this.lastError,
    };
  }

  enqueueNextMatch(createdAtIso: string): string {
    const tmpl = DEMO_MATCH_TEMPLATES[this.matchSeq % DEMO_MATCH_TEMPLATES.length];
    this.matchSeq += 1;
    const matchId = `demo-match-${this.matchSeq}`;
    const telemetryUrl = `https://demo.local/telemetry/${matchId}.json`;

    const rosterA: Array<[string, string, number]> = TEAM_A_PLAYERS.map(([accId, name], idx) => [
      accId,
      name,
      tmpl.teamA.kills[idx],
    ]);
    const rosterB: Array<[string, string, number]> = TEAM_B_PLAYERS.map(([accId, name], idx) => [
      accId,
      name,
      tmpl.teamB.kills[idx],
    ]);

    this.matches.set(
      matchId,
      buildMatchJson(
        matchId,
        tmpl.mapCode,
        createdAtIso,
        [
          [tmpl.teamA.rank, rosterA],
          [tmpl.teamB.rank, rosterB],
        ],
        telemetryUrl,
      ),
    );
    this.telemetries.set(telemetryUrl, buildTelemetryEvents(createdAtIso, tmpl.teamA, tmpl.teamB));

    for (const player of Object.values(this.players)) {
      player.match_ids.unshift(matchId);
    }
    return matchId;
  }
}

export async function seedDemoSession(
  manager: BrowserSessionManager,
  demoClient: DemoPubgApiClient,
): Promise<void> {
  await manager.updateSessionConfig({
    shard: "steam",
    game_mode: "squad",
    duration_minutes: 180,
    poll_interval_seconds: 60,
  });
  await manager.updateTeam("A", { captain_name: "AlphaLead", display_name: "알파 스쿼드" });
  await manager.updateTeam("B", { captain_name: "BravoLead", display_name: "브라보 스쿼드" });
  await manager.updateRules(createDefaultRuleConfig());
  await manager.updateOverlayOptions(
    createDefaultOverlayOptions({
      show_detail_stats: true,
      show_kills: true,
      show_placement_points: true,
      show_chickens: true,
      show_deaths: true,
      show_top10: true,
      show_player_stats: true,
    }),
  );
  await manager.startSession();

  const startIso = manager.state.session_start_time;
  const startMs = startIso ? parseUtcIso(startIso).getTime() : manager.nowFn().getTime();
  demoClient.enqueueNextMatch(new Date(startMs + 1000).toISOString());
  demoClient.enqueueNextMatch(new Date(startMs + 2000).toISOString());
  await manager.pollOnce();
}
