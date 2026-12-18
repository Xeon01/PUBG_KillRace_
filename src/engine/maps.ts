import type { MapInfo } from "../types/index.ts";

export const MAP_CATALOG: MapInfo[] = [
  { code: "Baltic_Main", label: "에란겔", size: "large", default_chicken_bonus: 10.0 },
  { code: "Desert_Main", label: "미라마", size: "large", default_chicken_bonus: 10.0 },
  { code: "Tiger_Main", label: "태이고", size: "large", default_chicken_bonus: 10.0 },
  { code: "Neon_Main", label: "론도", size: "large", default_chicken_bonus: 10.0 },
  { code: "DihorOtok_Main", label: "비켄디", size: "large", default_chicken_bonus: 10.0 },
  { code: "Kiki_Main", label: "데스턴", size: "large", default_chicken_bonus: 10.0 },
  { code: "Savage_Main", label: "사녹", size: "small", default_chicken_bonus: 6.0 },
  { code: "Summerland_Main", label: "카라킨", size: "small", default_chicken_bonus: 6.0 },
  { code: "Chimera_Main", label: "파라모", size: "small", default_chicken_bonus: 6.0 },
  { code: "Heaven_Main", label: "헤이븐", size: "small", default_chicken_bonus: 6.0 },
];

export const MAP_ALIASES: Record<string, string> = {
  Erangel_Main: "Baltic_Main",
  baltic_main: "Baltic_Main",
  erangel_main: "Baltic_Main",
  desert_main: "Desert_Main",
  tiger_main: "Tiger_Main",
  neon_main: "Neon_Main",
  dihorotok_main: "DihorOtok_Main",
  kiki_main: "Kiki_Main",
  savage_main: "Savage_Main",
  summerland_main: "Summerland_Main",
  chimera_main: "Chimera_Main",
  heaven_main: "Heaven_Main",
};

const MAP_BY_CODE: Record<string, MapInfo> = Object.fromEntries(
  MAP_CATALOG.map((item) => [item.code, item]),
);

export function normalizeMapCode(rawMap?: string | null): string {
  if (!rawMap) return "Unknown";
  const cleaned = rawMap.trim();
  if (!cleaned) return "Unknown";
  if (cleaned in MAP_BY_CODE) return cleaned;
  if (cleaned in MAP_ALIASES) return MAP_ALIASES[cleaned];
  const lowered = cleaned.toLowerCase();
  if (lowered in MAP_ALIASES) return MAP_ALIASES[lowered];
  return cleaned;
}

export function getMapLabel(rawMap?: string | null): string {
  const normalized = normalizeMapCode(rawMap);
  const info = MAP_BY_CODE[normalized];
  return info ? info.label : normalized;
}

export function chickenBonusMapBySize(large: number, small: number): Record<string, number> {
  return Object.fromEntries(
    MAP_CATALOG.map((item) => [item.code, item.size === "large" ? large : small]),
  );
}

export function defaultChickenBonusMap(): Record<string, number> {
  return Object.fromEntries(MAP_CATALOG.map((item) => [item.code, item.default_chicken_bonus]));
}

export function getMapCatalog(): MapInfo[] {
  return MAP_CATALOG.map((item) => ({ ...item }));
}
