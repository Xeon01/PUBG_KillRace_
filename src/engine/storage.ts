import type {
  BannerEvent,
  RulePreset,
  SessionState,
  StateEnvelope,
  TeamId,
  TeamState,
} from "../types/index.ts";
import {
  createDefaultOverlayOptions,
  createDefaultSessionState,
  createDefaultTeamState,
  getBuiltinPresets,
  normalizeRuleConfig,
} from "./defaults.ts";

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const STORAGE_KEYS = {
  API_KEY: "pubg_killrace:v1:apikey",
  SESSION_STATE: "pubg_killrace:v1:session_state",
  CUSTOM_PRESETS: "pubg_killrace:v1:custom_presets",
  ROOM_ID: "pubg_killrace:v1:room_id",
  LAST_ENVELOPE: "pubg_killrace:v1:last_envelope",
  LAST_BANNER: "pubg_killrace:v1:last_banner",
} as const;

function isStorageUsable(candidate: Storage | undefined): candidate is Storage {
  if (!candidate) return false;
  try {
    const probeKey = "__pubg_killrace_probe__";
    candidate.setItem(probeKey, "1");
    candidate.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

export function getBrowserStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  try {
    if (typeof window !== "undefined") {
      if (isStorageUsable(window.localStorage)) {
        return window.localStorage;
      }
      if (isStorageUsable(window.sessionStorage)) {
        return window.sessionStorage;
      }
    }
  } catch {
    // storage disabled or restricted
  }
  return null;
}

export function extractKeyFromText(raw: string): string | null {
  const text = raw.trim();
  if (!text) return null;
  if (text.startsWith("{")) {
    try {
      const payload = JSON.parse(text) as Record<string, unknown>;
      if (payload && typeof payload === "object" && !Array.isArray(payload)) {
        for (const field of ["api_key", "apikey", "key", "token"]) {
          const val = payload[field];
          if (typeof val === "string" && val.trim()) {
            return val.trim();
          }
        }
      }
    } catch {
      // fall through to plain text
    }
  }
  return text;
}

export function maskApiKey(key?: string | null): string | null {
  if (!key) return null;
  const cleaned = key.trim();
  if (!cleaned) return null;
  if (cleaned.length <= 4) return "*".repeat(cleaned.length);
  return `****${cleaned.slice(-4)}`;
}

export function loadApiKey(storageOverride?: StorageLike | null): string | null {
  const store = getBrowserStorage(storageOverride);
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_KEYS.API_KEY);
    if (!raw) return null;
    return extractKeyFromText(raw);
  } catch {
    return null;
  }
}

export function saveApiKey(key: string, storageOverride?: StorageLike | null): void {
  const cleaned = key.trim();
  if (!cleaned) {
    throw new Error("API key must not be empty.");
  }
  const store = getBrowserStorage(storageOverride);
  if (!store) return;
  store.setItem(STORAGE_KEYS.API_KEY, cleaned);
}

export function clearApiKey(storageOverride?: StorageLike | null): void {
  const store = getBrowserStorage(storageOverride);
  if (!store) return;
  store.removeItem(STORAGE_KEYS.API_KEY);
}

function hydrateTeamState(teamId: TeamId, raw: Partial<TeamState> | undefined): TeamState {
  const defaults = createDefaultTeamState(teamId);
  if (!raw || typeof raw !== "object") return defaults;
  return {
    ...defaults,
    ...raw,
    team_id: teamId,
    player_display_names:
      raw.player_display_names && typeof raw.player_display_names === "object"
        ? { ...raw.player_display_names }
        : {},
    locked_roster: Array.isArray(raw.locked_roster) ? raw.locked_roster : [],
    player_stats: Array.isArray(raw.player_stats) ? raw.player_stats : [],
  };
}

export function normalizeSessionState(raw: Partial<SessionState> | null | undefined): SessionState {
  const defaults = createDefaultSessionState();
  if (!raw || typeof raw !== "object") return defaults;
  const rawTeams = (raw.teams ?? {}) as Partial<Record<TeamId, Partial<TeamState>>>;
  return {
    ...defaults,
    ...raw,
    teams: {
      A: hydrateTeamState("A", rawTeams.A),
      B: hydrateTeamState("B", rawTeams.B),
    },
    rules: normalizeRuleConfig(raw.rules),
    overlay_options: createDefaultOverlayOptions(raw.overlay_options ?? {}),
    matches: Array.isArray(raw.matches) ? raw.matches : [],
    adjustments: Array.isArray(raw.adjustments) ? raw.adjustments : [],
    ignored_matches: Array.isArray(raw.ignored_matches) ? raw.ignored_matches : [],
    seen_match_ids:
      raw.seen_match_ids && typeof raw.seen_match_ids === "object"
        ? {
            A: Array.isArray(raw.seen_match_ids.A) ? raw.seen_match_ids.A : [],
            B: Array.isArray(raw.seen_match_ids.B) ? raw.seen_match_ids.B : [],
          }
        : { A: [], B: [] },
    final_result: raw.final_result ?? null,
  };
}

export function loadSessionState(storageOverride?: StorageLike | null): SessionState {
  const store = getBrowserStorage(storageOverride);
  if (!store) return createDefaultSessionState();
  try {
    const raw = store.getItem(STORAGE_KEYS.SESSION_STATE);
    if (!raw || !raw.trim()) return createDefaultSessionState();
    const parsed = JSON.parse(raw) as Partial<SessionState>;
    return normalizeSessionState(parsed);
  } catch {
    return createDefaultSessionState();
  }
}

export function saveSessionState(
  state: SessionState,
  storageOverride?: StorageLike | null,
): void {
  const store = getBrowserStorage(storageOverride);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEYS.SESSION_STATE, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export function loadCustomPresets(storageOverride?: StorageLike | null): RulePreset[] {
  const store = getBrowserStorage(storageOverride);
  if (!store) return [];
  try {
    const rawText = store.getItem(STORAGE_KEYS.CUSTOM_PRESETS);
    if (!rawText) return [];
    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed)) return [];
    const presets: RulePreset[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Partial<RulePreset>;
      if (typeof rec.id !== "string" || typeof rec.name !== "string") continue;
      presets.push({
        id: rec.id,
        name: rec.name,
        builtin: false,
        rules: normalizeRuleConfig(rec.rules),
      });
    }
    return presets;
  } catch {
    return [];
  }
}

export function serializeCustomPresets(presets: RulePreset[]): string {
  const customOnly = presets
    .filter((p) => !p.builtin)
    .map((p) => ({ ...p, builtin: false }));
  return JSON.stringify(customOnly, null, 2);
}

export function parseImportedPresets(rawJson: string): RulePreset[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("올바른 JSON 형식의 프리셋 파일이 아닙니다.");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("프리셋 JSON은 배열([]) 형태여야 합니다.");
  }

  const presets: RulePreset[] = [];
  for (const item of parsed) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Partial<RulePreset>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    if (!name) continue;
    const rawId = typeof rec.id === "string" ? rec.id.trim() : "";
    const id = rawId && !rawId.startsWith("builtin-") ? rawId : `custom-${generateShortId(8)}`;
    presets.push({
      id,
      name,
      builtin: false,
      rules: normalizeRuleConfig(rec.rules),
    });
  }

  if (presets.length === 0) {
    throw new Error("가져올 수 있는 유효한 프리셋이 없습니다.");
  }
  return presets;
}

export function saveCustomPresets(
  presets: RulePreset[],
  storageOverride?: StorageLike | null,
): void {
  const store = getBrowserStorage(storageOverride);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEYS.CUSTOM_PRESETS, serializeCustomPresets(presets));
  } catch {
    // ignore storage quota errors
  }
}

export function loadPresets(storageOverride?: StorageLike | null): RulePreset[] {
  return [...getBuiltinPresets(), ...loadCustomPresets(storageOverride)];
}

export function generateShortId(length = 8): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  }
  let out = "";
  for (let i = 0; i < length; i++) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

export function getOrCreateRoomId(storageOverride?: StorageLike | null): string {
  const store = getBrowserStorage(storageOverride);
  if (store) {
    try {
      const existing = store.getItem(STORAGE_KEYS.ROOM_ID)?.trim();
      if (existing) return existing;
    } catch {
      // ignore
    }
  }
  const fresh = generateShortId(8);
  if (store) {
    try {
      store.setItem(STORAGE_KEYS.ROOM_ID, fresh);
    } catch {
      // ignore
    }
  }
  return fresh;
}

export function regenerateRoomId(storageOverride?: StorageLike | null): string {
  const fresh = generateShortId(8);
  const store = getBrowserStorage(storageOverride);
  if (store) {
    try {
      store.setItem(STORAGE_KEYS.ROOM_ID, fresh);
    } catch {
      // ignore
    }
  }
  return fresh;
}

export function saveLastEnvelope(
  envelope: StateEnvelope,
  roomId: string,
  storageOverride?: StorageLike | null,
): void {
  const store = getBrowserStorage(storageOverride);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEYS.LAST_ENVELOPE, JSON.stringify({ roomId, envelope }));
  } catch {
    // ignore storage quota errors
  }
}

export function loadLastEnvelope(
  storageOverride?: StorageLike | null,
): { roomId: string; envelope: StateEnvelope } | null {
  const store = getBrowserStorage(storageOverride);
  if (!store) return null;
  try {
    const raw = store.getItem(STORAGE_KEYS.LAST_ENVELOPE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { roomId?: string; envelope?: StateEnvelope };
    if (parsed && parsed.envelope && typeof parsed.roomId === "string") {
      return { roomId: parsed.roomId, envelope: parsed.envelope };
    }
  } catch {
    // ignore
  }
  return null;
}

export function saveLastBanner(
  banner: BannerEvent,
  roomId: string,
  storageOverride?: StorageLike | null,
): void {
  const store = getBrowserStorage(storageOverride);
  if (!store) return;
  try {
    store.setItem(STORAGE_KEYS.LAST_BANNER, JSON.stringify({ roomId, banner }));
  } catch {
    // ignore
  }
}
