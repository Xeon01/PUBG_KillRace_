import type { GameMode, RosterMember } from "../types/index.ts";
import { getMapLabel, normalizeMapCode } from "./maps.ts";

export interface ParsedRosterMatch {
  match_id: string;
  map_code: string;
  map_label: string;
  game_mode: string;
  created_at: Date;
  rank: number;
  roster_members: RosterMember[];
  total_kills: number;
  telemetry_url: string | null;
  kills_by_player: Record<string, number>;
}

/** Parse an ISO-8601 timestamp into a UTC Date. */
export function parseUtcIso(ts: string): Date {
  let cleaned = ts.trim();
  const hasTz = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(cleaned);
  if (!hasTz) {
    cleaned += "Z";
  }
  const ms = Date.parse(cleaned);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid ISO timestamp: ${ts}`);
  }
  return new Date(ms);
}

/** Validate `sessionStartTime <= createdAt <= deadline` in UTC. */
export function isMatchWithinTimeWindow(
  createdAt: Date,
  sessionStartTime: Date,
  deadline: Date,
): [boolean, string] {
  const createdMs = createdAt.getTime();
  const startMs = sessionStartTime.getTime();
  const deadlineMs = deadline.getTime();

  if (createdMs < startMs) {
    return [false, "BEFORE_SESSION"];
  }
  if (createdMs > deadlineMs) {
    return [false, "TIME_EXCEEDED"];
  }
  return [true, "OK"];
}

export function isGameModeCompatible(matchGameMode: string, expectedMode: GameMode): boolean {
  const lowered = (matchGameMode || "").toLowerCase();
  if (!lowered) return true;
  if (expectedMode === "squad") return lowered.includes("squad");
  if (expectedMode === "duo") return lowered.includes("duo");
  return true;
}

export function matchesLockedRoster(
  lockedRoster: RosterMember[],
  candidateRoster: RosterMember[],
): boolean {
  if (lockedRoster.length === 0 || candidateRoster.length === 0) return false;
  const lockedIds = new Set(lockedRoster.map((m) => m.account_id));
  const candidateIds = new Set(candidateRoster.map((m) => m.account_id));
  if (lockedIds.size !== candidateIds.size) return false;
  for (const id of lockedIds) {
    if (!candidateIds.has(id)) return false;
  }
  return true;
}

type JsonRecord = Record<string, unknown>;

function asRecord(val: unknown): JsonRecord | null {
  return val !== null && typeof val === "object" && !Array.isArray(val)
    ? (val as JsonRecord)
    : null;
}

export function extractCaptainRosterFromMatch(
  matchJson: Record<string, unknown>,
  captainAccountId: string | null | undefined,
  captainName: string,
): ParsedRosterMatch | null {
  const data = asRecord(matchJson.data) ?? {};
  const attrs = asRecord(data.attributes) ?? {};
  const matchId = String(data.id ?? "");
  const rawMap = String(attrs.mapName ?? "");
  const mapCode = normalizeMapCode(rawMap);
  const mapLabel = getMapLabel(mapCode);
  const gameMode = String(attrs.gameMode ?? "");
  const createdAtRaw = attrs.createdAt;
  if (!createdAtRaw) return null;
  const createdAt = parseUtcIso(String(createdAtRaw));

  const included = Array.isArray(matchJson.included) ? matchJson.included : [];
  const participantsById: Record<string, JsonRecord> = {};
  const rosters: JsonRecord[] = [];
  const assetsById: Record<string, string> = {};

  for (const rawItem of included) {
    const item = asRecord(rawItem);
    if (!item) continue;
    const itemType = item.type;
    const itemId = item.id;
    if (itemType === "participant" && itemId) {
      participantsById[String(itemId)] = item;
    } else if (itemType === "roster") {
      rosters.push(item);
    } else if (itemType === "asset" && itemId) {
      const assetAttrs = asRecord(item.attributes);
      const assetUrl = assetAttrs?.URL;
      if (typeof assetUrl === "string" && assetUrl) {
        assetsById[String(itemId)] = assetUrl;
      }
    }
  }

  let telemetryUrl: string | null = null;
  const dataRel = asRecord(data.relationships);
  const relAssetsObj = asRecord(dataRel?.assets);
  const relAssets = Array.isArray(relAssetsObj?.data) ? relAssetsObj.data : [];
  for (const rawRef of relAssets) {
    const assetRef = asRecord(rawRef);
    const assetId = assetRef?.id;
    if (assetId && String(assetId) in assetsById) {
      telemetryUrl = assetsById[String(assetId)];
      break;
    }
  }
  if (telemetryUrl === null) {
    const firstAsset = Object.values(assetsById)[0];
    if (firstAsset) telemetryUrl = firstAsset;
  }

  let captainParticipantId: string | null = null;
  const captainNameLower = captainName.trim().toLowerCase();
  for (const [pid, pObj] of Object.entries(participantsById)) {
    const pAttrs = asRecord(pObj.attributes);
    const stats = asRecord(pAttrs?.stats) ?? {};
    const playerId = stats.playerId;
    const playerName = String(stats.name ?? "");
    if (captainAccountId && playerId === captainAccountId) {
      captainParticipantId = pid;
      break;
    }
    if (captainNameLower && playerName.toLowerCase() === captainNameLower) {
      captainParticipantId = pid;
      break;
    }
  }

  if (!captainParticipantId) return null;

  let targetRoster: JsonRecord | null = null;
  for (const roster of rosters) {
    const rosterRel = asRecord(roster.relationships);
    const partsObj = asRecord(rosterRel?.participants);
    const relParts = Array.isArray(partsObj?.data) ? partsObj.data : [];
    const memberPids = new Set(
      relParts
        .map((ref) => asRecord(ref)?.id)
        .filter((id): id is string | number => id !== undefined && id !== null)
        .map((id) => String(id)),
    );
    if (memberPids.has(captainParticipantId)) {
      targetRoster = roster;
      break;
    }
  }

  if (!targetRoster) return null;

  const rosterAttrs = asRecord(targetRoster.attributes) ?? {};
  const rosterStats = asRecord(rosterAttrs.stats) ?? {};
  const rank = Math.trunc(Number(rosterStats.rank ?? 99) || 99);

  const targetRel = asRecord(targetRoster.relationships);
  const targetPartsObj = asRecord(targetRel?.participants);
  const relParts = Array.isArray(targetPartsObj?.data) ? targetPartsObj.data : [];

  const rosterMembers: RosterMember[] = [];
  let totalKills = 0;
  const killsByPlayer: Record<string, number> = {};

  for (const rawRef of relParts) {
    const ref = asRecord(rawRef);
    const pid = ref?.id ? String(ref.id) : "";
    const pObj = participantsById[pid];
    if (!pObj) continue;
    const pAttrs = asRecord(pObj.attributes);
    const pStats = asRecord(pAttrs?.stats) ?? {};
    const accId = String(pStats.playerId ?? pid);
    const pName = String(pStats.name ?? accId);
    const kills = Math.max(0, Math.trunc(Number(pStats.kills ?? 0) || 0));
    totalKills += kills;
    killsByPlayer[accId] = (killsByPlayer[accId] ?? 0) + kills;
    rosterMembers.push({ account_id: accId, name: pName });
  }

  if (rosterMembers.length === 0) return null;

  return {
    match_id: matchId,
    map_code: mapCode,
    map_label: mapLabel,
    game_mode: gameMode,
    created_at: createdAt,
    rank,
    roster_members: rosterMembers,
    total_kills: totalKills,
    telemetry_url: telemetryUrl,
    kills_by_player: killsByPlayer,
  };
}
