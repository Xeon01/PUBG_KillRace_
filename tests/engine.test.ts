import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultRuleConfig, createDefaultSessionState, createDefaultTeamState, getBuiltinPresets, normalizeRuleConfig } from "../src/engine/defaults.ts";
import { DemoPubgApiClient, seedDemoSession } from "../src/engine/demoClient.ts";
import {
  extractCaptainRosterFromMatch,
  isGameModeCompatible,
  isMatchWithinTimeWindow,
  matchesLockedRoster,
  parseUtcIso,
} from "../src/engine/rosterTracker.ts";
import {
  analyzeTelemetry,
  calculateScore,
  determineWinner,
  requiresTelemetryForScoring,
} from "../src/engine/ruleEngine.ts";
import {
  BrowserPubgApiClient,
  PubgNotFoundError,
  buildCorsSafeMatchUrl,
} from "../src/engine/pubgClient.ts";
import { BrowserSessionManager } from "../src/engine/sessionManager.ts";
import { maskApiKey, parseImportedPresets, serializeCustomPresets, type StorageLike } from "../src/engine/storage.ts";
import type { MatchRecord, ScoreBreakdown, SessionState } from "../src/types/index.ts";

class MemoryStorage implements StorageLike {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

test("default S.U.P.E.R. rules placement and kills", () => {
  const rules = createDefaultRuleConfig();
  assert.equal(rules.scoring_mode, "super");
  assert.equal(rules.enable_placement_points, true);
  assert.equal(rules.enable_map_chicken_bonus, false);
  assert.equal(rules.enable_top10_bonus, false);
  assert.equal(rules.enable_death_penalty, false);
  assert.equal(rules.chicken_survivor_bonus_enabled, false);
  assert.equal(requiresTelemetryForScoring(rules, 1), false);

  const expectedPlacement: Record<number, number> = {
    1: 10,
    2: 6,
    3: 5,
    4: 4,
    5: 3,
    6: 2,
    7: 1,
    8: 1,
    9: 0,
    16: 0,
  };
  for (const [rankStr, expectedPts] of Object.entries(expectedPlacement)) {
    const b = calculateScore(rules, "Baltic_Main", Number(rankStr), 3);
    assert.equal(b.placement_points, expectedPts);
    assert.equal(b.chicken_bonus, 0);
    assert.equal(b.total_score, 3 + expectedPts);
  }
});

test("map-differentiated chicken bonus and Erangel_Main alias", () => {
  const rules = createDefaultRuleConfig({
    scoring_mode: "top10_bonus",
    enable_placement_points: false,
    enable_map_chicken_bonus: true,
  });
  assert.equal(calculateScore(rules, "Baltic_Main", 1, 0).chicken_bonus, 10);
  assert.equal(calculateScore(rules, "Erangel_Main", 1, 0).chicken_bonus, 10);
  assert.equal(calculateScore(rules, "Desert_Main", 1, 0).chicken_bonus, 10);
  assert.equal(calculateScore(rules, "Savage_Main", 1, 0).chicken_bonus, 6);
  assert.equal(calculateScore(rules, "Summerland_Main", 1, 0).chicken_bonus, 6);
  assert.equal(calculateScore(rules, "Baltic_Main", 2, 5).chicken_bonus, 0);
});

test("normalizeRuleConfig backfills legacy scoring_mode fields", () => {
  const legacy = normalizeRuleConfig({ scoring_mode: "death_penalty_top10_exempt" });
  assert.equal(legacy.enable_placement_points, false);
  assert.equal(legacy.enable_map_chicken_bonus, true);
});

test("death penalty with Top 10 exemption", () => {
  const rules = createDefaultRuleConfig({
    kill_points: 1,
    scoring_mode: "death_penalty_top10_exempt",
    enable_placement_points: false,
    enable_top10_bonus: false,
    enable_death_penalty: true,
    death_penalty_points: 3,
    top10_exempts_death_penalty: true,
    chicken_survivor_bonus_enabled: false,
  });

  const out = calculateScore(rules, "Baltic_Main", 11, 3, 4);
  assert.equal(out.death_penalty, 12);
  assert.equal(out.death_penalty_exempted, false);
  assert.equal(out.total_score, -9);

  const top10 = calculateScore(rules, "Baltic_Main", 10, 3, 3);
  assert.equal(top10.death_penalty, 0);
  assert.equal(top10.death_penalty_exempted, true);
  assert.equal(top10.total_score, 3);
});

test("telemetry analysis handles groggy=alive, revive, redeploy, and enemy killers excluding teamkills", () => {
  const rosterIds = new Set(["p1", "p2", "p3", "p4"]);
  const events = [
    {
      _T: "LogPlayerKillV2",
      _D: "2026-12-13T10:10:00Z",
      victim: { accountId: "p3", name: "Mate3", health: 0 },
      killer: { accountId: "enemy-1", name: "AimbotGuy", health: 100 },
    },
    {
      _T: "LogPlayerKillV2",
      _D: "2026-12-13T10:12:00Z",
      victim: { accountId: "p4", name: "Mate4", health: 0 },
      killer: { accountId: "enemy-2", name: "CampKing", health: 100 },
    },
    {
      _T: "LogPlayerRedeploy",
      _D: "2026-12-13T10:16:00Z",
      character: { accountId: "p4", name: "Mate4", health: 100 },
    },
    {
      _T: "LogPlayerMakeGroggy",
      _D: "2026-12-13T10:25:00Z",
      victim: { accountId: "p2", name: "Mate2", health: 0 },
    },
    {
      _T: "LogPlayerMakeGroggy",
      _D: "2026-12-13T10:20:00Z",
      victim: { accountId: "p1", name: "Mate1", health: 0 },
    },
    {
      _T: "LogPlayerRevive",
      _D: "2026-12-13T10:20:10Z",
      victim: { accountId: "p1", name: "Mate1", health: 50 },
    },
    {
      _T: "LogPlayerKillV2",
      _D: "2026-12-13T10:22:00Z",
      victim: { accountId: "p1", name: "Mate1", health: 0 },
      killer: { accountId: "p2", name: "Mate2", health: 100 }, // teamkill shouldn't appear in enemy_killers
    },
    {
      _T: "LogPlayerRedeployBRStart",
      _D: "2026-12-13T10:23:00Z",
      character: { accountId: "p1", name: "Mate1", health: 100 },
    },
    {
      _T: "LogMatchEnd",
      _D: "2026-12-13T10:25:05Z",
      characters: [
        { character: { accountId: "p1", name: "Mate1", health: 80, isGroggy: false }, isGroggy: false },
        { character: { accountId: "p2", name: "Mate2", health: 0, isGroggy: true }, isGroggy: true },
        { character: { accountId: "p3", name: "Mate3", health: 0, isGroggy: false }, isGroggy: false },
        { character: { accountId: "p4", name: "Mate4", health: 100, isGroggy: false }, isGroggy: false },
      ],
    },
  ];

  const analysis = analyzeTelemetry(events, rosterIds);
  assert.equal(analysis.deaths, 3);
  assert.deepEqual(analysis.deaths_by_player, { p1: 1, p2: 0, p3: 1, p4: 1 });
  assert.equal(analysis.survivors_count, 3);
  assert.deepEqual(analysis.enemy_killers, ["AimbotGuy", "CampKing"]);

  const rules = createDefaultRuleConfig({
    scoring_mode: "top10_bonus",
    enable_placement_points: false,
    enable_map_chicken_bonus: true,
    enable_top10_bonus: true,
    top10_bonus_points: 3,
    chicken_survivor_bonus_enabled: true,
    chicken_survivor_bonus_per_player: 1,
  });
  const breakdown = calculateScore(rules, "Baltic_Main", 1, 7, analysis.deaths, analysis.survivors_count);
  assert.equal(breakdown.survivor_bonus, 3);
  assert.equal(breakdown.total_score, 23);
});

test("requiresTelemetryForScoring optimization", () => {
  const fast = createDefaultRuleConfig({
    enable_death_penalty: false,
    chicken_survivor_bonus_enabled: true,
    always_fetch_enemy_killers: false,
  });
  assert.equal(requiresTelemetryForScoring(fast, 2), false);
  assert.equal(requiresTelemetryForScoring(fast, 2, true), true);
  assert.equal(requiresTelemetryForScoring(fast, 1), true);

  const noSurv = createDefaultRuleConfig({
    enable_death_penalty: false,
    chicken_survivor_bonus_enabled: false,
    always_fetch_enemy_killers: false,
  });
  assert.equal(requiresTelemetryForScoring(noSurv, 1), false);
});

test("determineWinner uses total score only and ends in DRAW when tied", () => {
  const makeRec = (teamId: "A" | "B", rank: number, kills: number, total: number): MatchRecord => ({
    record_id: `${teamId}-${rank}-${kills}`,
    match_id: `m-${teamId}-${rank}`,
    team_id: teamId,
    map_code: "Baltic_Main",
    map_label: "에란겔",
    created_at: "2026-12-13T10:10:00Z",
    settled_at: "2026-12-13T10:30:00Z",
    rank,
    status: "VALID",
    breakdown: {
      kills,
      kill_score: kills,
      placement_points: 0,
      chicken_bonus: 0,
      top10_bonus: 0,
      deaths: 0,
      death_penalty: 0,
      death_penalty_exempted: false,
      survivors_count: 0,
      survivor_bonus: 0,
      total_score: total,
    } satisfies ScoreBreakdown,
    roster_members: [{ account_id: "x", name: "X" }],
    player_stats: [],
    enemy_killers: [],
    telemetry_used: false,
    is_manual: false,
    locked_roster_on_this_match: false,
  });

  const baseState = (): SessionState => ({
    ...createDefaultSessionState(),
    teams: {
      A: createDefaultTeamState("A", { display_name: "TeamA" }),
      B: createDefaultTeamState("B", { display_name: "TeamB" }),
    },
    matches: [],
  });

  // Higher total score wins
  const sWin = baseState();
  sWin.matches = [makeRec("A", 5, 12, 20), makeRec("B", 1, 10, 25)];
  const rWin = determineWinner(sWin);
  assert.equal(rWin.winner_team_id, "B");
  assert.equal(rWin.winner_display_name, "TeamB");
  assert.ok(rWin.reason.includes("총점 우세"));

  // Tied total score ends in DRAW even when kills and ranks differ
  const sDrawDiffStats = baseState();
  sDrawDiffStats.matches = [makeRec("A", 8, 12, 20), makeRec("B", 1, 5, 20)];
  const rDraw = determineWinner(sDrawDiffStats);
  assert.equal(rDraw.winner_team_id, "DRAW");
  assert.equal(rDraw.winner_display_name, "무승부 (DRAW)");
  assert.ok(rDraw.reason.includes("동점"));
});

test("rosterTracker time window, game mode, and roster extraction", async () => {
  const start = parseUtcIso("2026-12-13T10:00:00Z");
  const deadline = parseUtcIso("2026-12-13T12:00:00Z");
  assert.deepEqual(
    isMatchWithinTimeWindow(parseUtcIso("2026-12-13T09:59:59Z"), start, deadline),
    [false, "BEFORE_SESSION"],
  );
  assert.deepEqual(
    isMatchWithinTimeWindow(parseUtcIso("2026-12-13T12:00:00Z"), start, deadline),
    [true, "OK"],
  );
  assert.deepEqual(
    isMatchWithinTimeWindow(parseUtcIso("2026-12-13T12:00:01Z"), start, deadline),
    [false, "TIME_EXCEEDED"],
  );

  assert.equal(isGameModeCompatible("squad-fpp", "squad"), true);
  assert.equal(isGameModeCompatible("solo-fpp", "squad"), false);
  assert.equal(isGameModeCompatible("duo-fpp", "duo"), true);

  const demoClient = new DemoPubgApiClient();
  const mid = demoClient.enqueueNextMatch("2026-12-13T10:15:00Z");
  const matchJson = await demoClient.getMatch("steam", mid);
  const parsed = extractCaptainRosterFromMatch(matchJson, "acc-a1", "AlphaLead");
  assert.ok(parsed);
  assert.equal(parsed.rank, 1);
  assert.equal(parsed.total_kills, 11);
  assert.equal(parsed.roster_members.length, 4);

  assert.equal(
    matchesLockedRoster(parsed.roster_members, [...parsed.roster_members].reverse()),
    true,
  );
  assert.equal(
    matchesLockedRoster(parsed.roster_members, parsed.roster_members.slice(0, 3)),
    false,
  );
});

test("sessionManager demo seeding, match polling, exception controls, lifecycle, and presets", async () => {
  let fakeNowMs = Date.parse("2026-12-18T12:00:00Z");
  const demoClient = new DemoPubgApiClient();
  const storage = new MemoryStorage();
  const events: string[] = [];

  const mgr = new BrowserSessionManager({
    pubgClient: demoClient,
    storage,
    nowFn: () => new Date(fakeNowMs),
    demoMode: true,
    persistEnabled: false,
  });
  mgr.subscribe((evt) => {
    events.push(evt.type === "banner" ? `banner:${evt.banner.kind}` : "state");
  });

  await mgr.startup();
  await seedDemoSession(mgr, demoClient);

  // 2 initial matches per team => 4 matches total
  assert.equal(mgr.state.matches.length, 4);
  assert.equal(mgr.state.teams.A.roster_locked, true);
  assert.equal(mgr.state.teams.B.roster_locked, true);
  assert.equal(mgr.state.teams.A.valid_match_count, 2);
  assert.equal(mgr.state.teams.B.valid_match_count, 2);
  // Match 1 (A: #1 +10 + 11K = 21, B: #3 +5 + 7K = 12) + Match 2 (A: #4 +4 + 6K = 10, B: #2 +6 + 9K = 15)
  assert.equal(mgr.state.teams.A.total_score, 31);
  assert.equal(mgr.state.teams.B.total_score, 27);

  // Enqueue 3rd match and poll
  fakeNowMs += 30_000;
  demoClient.enqueueNextMatch(new Date(fakeNowMs).toISOString());
  await mgr.pollOnce();
  assert.equal(mgr.state.matches.length, 6);
  assert.ok(events.includes("banner:MATCH_ADDED"));

  // Void cheater match
  const firstMatchId = mgr.state.matches[0].record_id;
  await mgr.voidCheaterMatch(firstMatchId);
  assert.equal(mgr.state.matches[0].status, "VOID_CHEATER");
  assert.ok(events.includes("banner:MATCH_VOIDED"));

  // Toggle exclude restores to VALID
  await mgr.toggleExcludeMatch(firstMatchId);
  assert.equal(mgr.state.matches[0].status, "VALID");

  // Adjust score & add manual match
  await mgr.adjustScore("B", 5, "보너스");
  assert.equal(mgr.state.teams.B.manual_score_adjustment, 5);
  await mgr.addManualMatch({
    team_id: "A",
    map_code: "Baltic_Main",
    rank: 1,
    kills: 5,
    deaths: 0,
    survivors_count: 4,
    note: "수동 테스트",
  });
  assert.equal(mgr.state.matches[mgr.state.matches.length - 1].is_manual, true);

  // Pause, extend, resume, finalize, reset
  await mgr.pauseSession();
  assert.equal(mgr.state.status, "PAUSED");
  await mgr.extendTimer(10);
  assert.equal(mgr.state.duration_minutes, 190);
  await mgr.resumeSession();
  assert.equal(mgr.state.status, "RUNNING");
  await mgr.finalizeSession();
  assert.equal(mgr.state.status, "FINALIZED");
  assert.ok(mgr.state.final_result);

  await mgr.resetSession(true, true);
  assert.equal(mgr.state.status, "IDLE");
  assert.equal(mgr.state.matches.length, 0);
  assert.equal(mgr.state.teams.A.captain_name, "AlphaLead");

  // Presets CRUD on persistent manager
  const liveMgr = new BrowserSessionManager({
    pubgClient: demoClient,
    storage,
    persistEnabled: true,
  });
  await liveMgr.startup();
  const initialPresets = liveMgr.listPresets();
  assert.equal(initialPresets.length, 4);
  await assert.rejects(() => liveMgr.deletePreset("builtin-super-standard"));
  const afterCreate = await liveMgr.createPreset("내 프리셋", createDefaultRuleConfig({ kill_points: 2 }));
  assert.equal(afterCreate.length, 5);
  const customId = afterCreate[4].id;
  const afterDelete = await liveMgr.deletePreset(customId);
  assert.equal(afterDelete.length, 4);

  // maskApiKey parity
  assert.equal(maskApiKey("abcdef1234"), "****1234");
  assert.equal(maskApiKey("1234"), "****");
  assert.equal(maskApiKey(""), null);

  await mgr.shutdown();
  await liveMgr.shutdown();
});

test("browser storage persistence for API key, custom presets, Demo Mode visibility, and presets.json import/export", async () => {
  const storage = new MemoryStorage();
  const demoClient = new DemoPubgApiClient();

  // 1. Save API key & custom preset in live manager
  const mgr1 = new BrowserSessionManager({
    pubgClient: demoClient,
    storage,
    persistEnabled: true,
  });
  await mgr1.startup();
  assert.equal(mgr1.getEnvelope().api_key_status, "missing");

  const afterKey = await mgr1.setAndValidateApiKey("pubg-secret-key-9876", "kakao");
  assert.equal(afterKey.api_key_status, "valid");
  assert.equal(afterKey.masked_api_key, "****9876");
  assert.equal(afterKey.session.shard, "kakao");

  await mgr1.createPreset("저장된 킬내기", createDefaultRuleConfig({ kill_points: 1.5 }));
  await mgr1.shutdown();

  // 2. Restart live manager -> restores API key ("loaded") and custom preset
  const mgr2 = new BrowserSessionManager({
    pubgClient: new DemoPubgApiClient(),
    storage,
    persistEnabled: true,
  });
  const restoredEnv = await mgr2.startup();
  assert.equal(restoredEnv.api_key_status, "loaded");
  assert.equal(restoredEnv.masked_api_key, "****9876");
  assert.equal(mgr2.listPresets().length, 5);
  assert.equal(mgr2.listPresets()[4].name, "저장된 킬내기");

  // 3. Demo Mode still sees browser-saved custom presets while keeping API key isolated
  const demoMgr = new BrowserSessionManager({
    pubgClient: new DemoPubgApiClient(),
    storage,
    demoMode: true,
    persistEnabled: false,
  });
  await demoMgr.startup();
  assert.equal(demoMgr.listPresets().length, 5);
  assert.equal(demoMgr.listPresets()[4].name, "저장된 킬내기");

  // 4. Import presets.json (including legacy scoring_mode backfill) & serialize round-trip
  const importedJson = JSON.stringify([
    {
      id: "custom-cae44adc",
      name: "킬내기",
      builtin: false,
      rules: {
        kill_points: 1.0,
        scoring_mode: "death_penalty_top10_exempt",
        enable_death_penalty: true,
        death_penalty_points: 3.0,
      },
    },
  ]);
  const afterImport = await mgr2.importPresets(importedJson);
  assert.equal(afterImport.length, 6);
  const importedPreset = afterImport.find((p) => p.name === "킬내기");
  assert.ok(importedPreset);
  assert.equal(importedPreset.rules.enable_placement_points, false);
  assert.equal(importedPreset.rules.enable_map_chicken_bonus, true);

  const exportedJson = serializeCustomPresets(afterImport);
  assert.equal(parseImportedPresets(exportedJson).length, 2);

  await assert.rejects(() => mgr2.importPresets("{not-json"));
  await assert.rejects(() => mgr2.importPresets(JSON.stringify([{ name: "" }])));

  // 5. Clearing API key removes it from storage across restarts
  const clearedEnv = await mgr2.clearApiKey();
  assert.equal(clearedEnv.api_key_status, "missing");
  assert.equal(clearedEnv.masked_api_key, null);
  await mgr2.shutdown();

  const mgr3 = new BrowserSessionManager({
    pubgClient: new DemoPubgApiClient(),
    storage,
    persistEnabled: true,
  });
  const afterClearRestart = await mgr3.startup();
  assert.equal(afterClearRestart.api_key_status, "missing");
  assert.equal(afterClearRestart.masked_api_key, null);

  await demoMgr.shutdown();
  await mgr3.shutdown();
});

test("Option B built-in preset uses large=8 and small=5 map chicken defaults", () => {
  const presets = getBuiltinPresets();
  const optionB = presets.find((p) => p.id === "builtin-death-penalty-exempt");
  assert.ok(optionB);
  assert.equal(optionB.rules.chicken_bonus_by_map.Baltic_Main, 8);
  assert.equal(optionB.rules.chicken_bonus_by_map.Desert_Main, 8);
  assert.equal(optionB.rules.chicken_bonus_by_map.Savage_Main, 5);
  assert.equal(optionB.rules.chicken_bonus_by_map.Summerland_Main, 5);
  assert.equal(optionB.rules.default_chicken_bonus, 5);
});

test("bot kill detection, per-match cap (default 4 / 0 exclude), custom bot points, and demo recalculate", async () => {
  const rosterIds = new Set(["p1", "p2"]);
  const events = [
    // 2 bot kills by roster teammates (one uppercase AI. prefix check too)
    {
      _T: "LogPlayerKillV2",
      _D: "2026-12-19T01:01:00Z",
      victim: { accountId: "ai.101", name: "BotA", health: 0 },
      killer: { accountId: "p1", name: "Mate1", health: 100 },
    },
    {
      _T: "LogPlayerKillV2",
      _D: "2026-12-19T01:02:00Z",
      victim: { accountId: "AI.102", name: "BotB", health: 0 },
      killer: { accountId: "p2", name: "Mate2", health: 100 },
    },
    // Bot kill by non-roster enemy should NOT count
    {
      _T: "LogPlayerKillV2",
      _D: "2026-12-19T01:03:00Z",
      victim: { accountId: "ai.103", name: "BotC", health: 0 },
      killer: { accountId: "account.enemy", name: "Enemy", health: 100 },
    },
    // Human kill by roster teammate should NOT count as bot kill
    {
      _T: "LogPlayerKillV2",
      _D: "2026-12-19T01:04:00Z",
      victim: { accountId: "account.human", name: "HumanEnemy", health: 0 },
      killer: { accountId: "p1", name: "Mate1", health: 100 },
    },
  ];
  const analysis = analyzeTelemetry(events, rosterIds);
  assert.equal(analysis.bot_kills, 2);
  assert.deepEqual(analysis.bot_kills_by_player, { p1: 1, p2: 1 });

  // Both off -> legacy behavior & telemetry not required for bot kills
  const baseRules = createDefaultRuleConfig();
  assert.equal(baseRules.max_bot_kills_per_match, 4);
  assert.equal(requiresTelemetryForScoring(baseRules, 2), false);
  const unadjusted = calculateScore(baseRules, "Baltic_Main", 10, 10, 0, 0, 6);
  assert.equal(unadjusted.kill_score, 10);
  assert.equal(unadjusted.bot_kills, 6);
  assert.equal(unadjusted.counted_bot_kills, 6);

  // Cap ON (max 4): 4 human + 6 bot = 10 total -> 4 human + 4 counted bot = 8 pts
  const capRules = createDefaultRuleConfig({
    enable_placement_points: false,
    enable_bot_kill_cap: true,
    max_bot_kills_per_match: 4,
  });
  assert.equal(requiresTelemetryForScoring(capRules, 2), true);
  const capped = calculateScore(capRules, "Baltic_Main", 10, 10, 0, 0, 6);
  assert.equal(capped.counted_bot_kills, 4);
  assert.equal(capped.kill_score, 8);

  // Cap ON (max 0): exclude all bot kills -> 4 human = 4 pts
  const zeroCapRules = createDefaultRuleConfig({
    enable_placement_points: false,
    enable_bot_kill_cap: true,
    max_bot_kills_per_match: 0,
  });
  const excluded = calculateScore(zeroCapRules, "Baltic_Main", 10, 10, 0, 0, 6);
  assert.equal(excluded.counted_bot_kills, 0);
  assert.equal(excluded.kill_score, 4);

  // Custom points ON (0.5) + Cap ON (4): 4*1.0 + 4*0.5 = 6.0 pts
  const customCapRules = createDefaultRuleConfig({
    enable_placement_points: false,
    enable_bot_kill_cap: true,
    max_bot_kills_per_match: 4,
    enable_bot_kill_custom_points: true,
    bot_kill_points: 0.5,
  });
  const customScored = calculateScore(customCapRules, "Baltic_Main", 10, 10, 0, 0, 6);
  assert.equal(customScored.counted_bot_kills, 4);
  assert.equal(customScored.kill_score, 6);

  // Demo recalculate integration: Match 1 Team A has 5 bot kills (capped to 4 at 0.5pt -> -3.5pt vs 5pt)
  const demoClient = new DemoPubgApiClient();
  const demoMgr = new BrowserSessionManager({
    pubgClient: demoClient,
    storage: new MemoryStorage(),
    demoMode: true,
    persistEnabled: false,
  });
  await demoMgr.startup();
  await seedDemoSession(demoMgr, demoClient);
  const teamAMatch1Before = demoMgr.state.matches.find((m) => m.team_id === "A");
  assert.ok(teamAMatch1Before);
  assert.equal(teamAMatch1Before.breakdown.bot_kills, 5);
  assert.equal(teamAMatch1Before.breakdown.total_score, 21); // 10 placement + 11 kills

  await demoMgr.updateRules(
    createDefaultRuleConfig({
      enable_bot_kill_cap: true,
      max_bot_kills_per_match: 4,
      enable_bot_kill_custom_points: true,
      bot_kill_points: 0.5,
    }),
  );
  await demoMgr.recalculateExistingMatches();
  const teamAMatch1After = demoMgr.state.matches.find((m) => m.team_id === "A");
  assert.ok(teamAMatch1After);
  // 10 placement + (6 human * 1.0 + 4 counted bot * 0.5) = 18
  assert.equal(teamAMatch1After.breakdown.counted_bot_kills, 4);
  assert.equal(teamAMatch1After.breakdown.kill_score, 8);
  assert.equal(teamAMatch1After.breakdown.total_score, 18);

  await demoMgr.shutdown();
});

test("getMatch uses CloudFront CORS-safe URL and retries fallback on network/CORS TypeError", async () => {
  const matchId = "13ab8b2e-c1aa-4881-9f07-29f127c1f8ba";
  const primary = buildCorsSafeMatchUrl("steam", matchId, "primary");
  const fallback = buildCorsSafeMatchUrl("steam", matchId, "fallback");

  assert.equal(primary, `https://api.pubg.com/shards/steam/%6datches/${matchId}`);
  assert.equal(new URL(primary).href, primary);
  assert.equal(fallback, "https://api.pubg.com/shards/steam/matches/%313ab8b2e-c1aa-4881-9f07-29f127c1f8ba");
  assert.equal(new URL(fallback).href, fallback);

  const client = new BrowserPubgApiClient();
  const originalFetch = globalThis.fetch;
  const calledUrls: string[] = [];

  try {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calledUrls.push(url);
      if (url === primary) {
        throw new TypeError("Failed to fetch");
      }
      if (url === fallback) {
        return new Response(JSON.stringify({ data: { id: matchId } }), {
          status: 200,
          headers: { "Content-Type": "application/vnd.api+json" },
        });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const match = await client.getMatch("steam", matchId);
    assert.deepEqual(match, { data: { id: matchId } });
    assert.deepEqual(calledUrls, [primary, fallback]);

    // Subsequent call must be served from cache without calling fetch again
    const cached = await client.getMatch("steam", matchId);
    assert.deepEqual(cached, { data: { id: matchId } });
    assert.equal(calledUrls.length, 2);

    // Non-network errors (e.g. 404) must fail immediately without fallback retry
    const missingId = "00000000-0000-0000-0000-000000000000";
    const missingPrimary = buildCorsSafeMatchUrl("steam", missingId, "primary");
    await assert.rejects(() => client.getMatch("steam", missingId), PubgNotFoundError);
    assert.deepEqual(calledUrls, [primary, fallback, missingPrimary]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
