import type { RateLimitStatus } from "../types/index.ts";

export const PUBG_API_BASE = "https://api.pubg.com";

export interface PlayerLookupInfo {
  account_id: string;
  name: string;
  match_ids: string[];
}

export interface IPubgClient {
  lastPollAt: string | null;
  pollingActive: boolean;
  lastError: string | null;
  readonly hasApiKey: boolean;
  setApiKey(apiKey: string | null): void;
  close(): Promise<void>;
  validateApiKey(apiKey: string, shard?: string): Promise<boolean>;
  getPlayersByNames(shard: string, names: string[]): Promise<Record<string, PlayerLookupInfo>>;
  getMatch(shard: string, matchId: string): Promise<Record<string, unknown>>;
  getTelemetry(telemetryUrl: string): Promise<Array<Record<string, unknown>>>;
  getRateLimitStatus(): RateLimitStatus;
}

export class PubgApiError extends Error {
  readonly statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = "PubgApiError";
    this.statusCode = statusCode;
  }
}

export class PubgAuthError extends PubgApiError {
  constructor(message: string, statusCode = 401) {
    super(message, statusCode);
    this.name = "PubgAuthError";
  }
}

export class PubgRateLimitError extends PubgApiError {
  constructor(message: string, statusCode = 429) {
    super(message, statusCode);
    this.name = "PubgRateLimitError";
  }
}

export class PubgNotFoundError extends PubgApiError {
  constructor(message: string, statusCode = 404) {
    super(message, statusCode);
    this.name = "PubgNotFoundError";
  }
}

export class PubgNetworkError extends PubgApiError {
  constructor(message: string) {
    super(message);
    this.name = "PubgNetworkError";
  }
}

/**
 * Builds a match endpoint URL whose CloudFront cache key avoids poisoned non-CORS
 * entries cached when non-browser clients fetch `/matches/{id}` without an Origin header.
 */
export function buildCorsSafeMatchUrl(
  shard: string,
  matchId: string,
  variant: "primary" | "fallback" = "primary",
): string {
  const encodedShard = encodeURIComponent(shard);
  const encodedMatchId = encodeURIComponent(matchId);
  if (variant === "primary") {
    return `${PUBG_API_BASE}/shards/${encodedShard}/%6datches/${encodedMatchId}`;
  }
  if (encodedMatchId.length > 0 && !encodedMatchId.startsWith("%")) {
    const firstCode = encodedMatchId.charCodeAt(0);
    if (firstCode < 0x80) {
      const hex = firstCode.toString(16).padStart(2, "0");
      const altMatchId = `%${hex}${encodedMatchId.slice(1)}`;
      return `${PUBG_API_BASE}/shards/${encodedShard}/matches/${altMatchId}`;
    }
  }
  return `${PUBG_API_BASE}/shards/${encodedShard}/m%61tches/${encodedMatchId}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class SlidingWindowRateLimiter {
  readonly maxRequests: number;
  readonly windowMs: number;
  private timestamps: number[] = [];
  private acquireChain: Promise<void> = Promise.resolve();
  headerLimit: number | null = null;
  headerRemaining: number | null = null;
  headerResetEpoch: number | null = null;

  constructor(maxRequests = 10, windowSeconds = 60) {
    this.maxRequests = maxRequests;
    this.windowMs = windowSeconds * 1000;
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }
  }

  acquire(): Promise<void> {
    const next = this.acquireChain.then(() => this.acquireSlot());
    this.acquireChain = next.catch(() => {});
    return next;
  }

  private async acquireSlot(): Promise<void> {
    while (true) {
      const nowMs = Date.now();
      this.prune(nowMs);
      const limit = this.headerLimit ?? this.maxRequests;
      if (this.timestamps.length < limit) {
        this.timestamps.push(nowMs);
        return;
      }
      const waitMs = Math.max(250, this.timestamps[0] + this.windowMs - nowMs + 50);
      await sleep(Math.min(waitMs, 5000));
    }
  }

  updateFromHeaders(headers: Headers): void {
    try {
      const limitRaw = headers.get("X-RateLimit-Limit");
      const remRaw = headers.get("X-RateLimit-Remaining");
      const resetRaw = headers.get("X-RateLimit-Reset");
      if (limitRaw !== null) {
        const parsed = Number.parseInt(limitRaw, 10);
        if (!Number.isNaN(parsed) && parsed > 0) this.headerLimit = parsed;
      }
      if (remRaw !== null) {
        const parsed = Number.parseInt(remRaw, 10);
        if (!Number.isNaN(parsed)) this.headerRemaining = parsed;
      }
      if (resetRaw !== null) {
        const parsed = Number.parseInt(resetRaw, 10);
        if (!Number.isNaN(parsed)) this.headerResetEpoch = parsed;
      }
    } catch {
      // Ignore inaccessible headers under CORS
    }
  }

  snapshot(): {
    limit: number;
    remaining: number;
    resetAt: string | null;
    recentRequests60s: number;
  } {
    const nowMs = Date.now();
    this.prune(nowMs);
    const recent = this.timestamps.length;
    const limit = this.headerLimit ?? this.maxRequests;
    const localRemaining = Math.max(0, limit - recent);

    let remaining = localRemaining;
    if (this.headerRemaining !== null && this.headerResetEpoch !== null) {
      const nowEpoch = nowMs / 1000;
      if (nowEpoch < this.headerResetEpoch) {
        remaining = Math.min(localRemaining, Math.max(0, this.headerRemaining));
      }
    }

    const resetAt =
      this.headerResetEpoch !== null
        ? new Date(this.headerResetEpoch * 1000).toISOString()
        : null;

    return {
      limit,
      remaining,
      resetAt,
      recentRequests60s: recent,
    };
  }
}

export class BrowserPubgApiClient implements IPubgClient {
  private apiKey: string | null = null;
  readonly rateLimiter: SlidingWindowRateLimiter;
  private readonly timeoutMs: number;
  private readonly matchCache = new Map<string, Record<string, unknown>>();
  private readonly maxCacheEntries = 60;

  lastPollAt: string | null = null;
  pollingActive = false;
  lastError: string | null = null;

  constructor(
    apiKey: string | null = null,
    rateLimiter?: SlidingWindowRateLimiter,
    timeoutSeconds = 15,
  ) {
    this.apiKey = apiKey ? apiKey.trim() || null : null;
    this.rateLimiter = rateLimiter ?? new SlidingWindowRateLimiter();
    this.timeoutMs = timeoutSeconds * 1000;
  }

  setApiKey(apiKey: string | null): void {
    this.apiKey = apiKey ? apiKey.trim() || null : null;
  }

  get hasApiKey(): boolean {
    return Boolean(this.apiKey);
  }

  async close(): Promise<void> {
    return;
  }

  private async requestJson<T>(
    url: string,
    opts: {
      apiKeyOverride?: string | null;
      useAuth?: boolean;
      consumeRateLimit?: boolean;
      sendAcceptHeader?: boolean;
    } = {},
  ): Promise<T> {
    const {
      apiKeyOverride,
      useAuth = true,
      consumeRateLimit = true,
      sendAcceptHeader = true,
    } = opts;
    const key = (apiKeyOverride !== undefined ? apiKeyOverride : this.apiKey) ?? "";
    if (useAuth && !key) {
      throw new PubgAuthError("PUBG API key is not configured.", 401);
    }

    if (consumeRateLimit) {
      await this.rateLimiter.acquire();
    }

    const headers: Record<string, string> = {};
    if (sendAcceptHeader) {
      headers.Accept = "application/vnd.api+json";
    }
    if (useAuth) {
      headers.Authorization = `Bearer ${key}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const fetchInit: RequestInit =
        Object.keys(headers).length > 0
          ? { method: "GET", headers, signal: controller.signal }
          : { method: "GET", signal: controller.signal };
      const resp = await fetch(url, fetchInit);

      if (consumeRateLimit) {
        this.rateLimiter.updateFromHeaders(resp.headers);
      }

      if (resp.status === 401) {
        throw new PubgAuthError("PUBG API returned 401 Unauthorized.", 401);
      }
      if (resp.status === 404) {
        throw new PubgNotFoundError(`Resource not found: ${url}`, 404);
      }
      if (resp.status === 429) {
        throw new PubgRateLimitError("PUBG API rate limit exceeded (429).", 429);
      }
      if (resp.status >= 400) {
        const body = await resp.text().catch(() => "");
        throw new PubgApiError(
          `PUBG API error ${resp.status}: ${body.slice(0, 200)}`,
          resp.status,
        );
      }
      return (await resp.json()) as T;
    } catch (err) {
      if (err instanceof PubgApiError) {
        throw err;
      }
      if (err instanceof DOMException && err.name === "AbortError") {
        throw new PubgApiError("PUBG API 요청 시간이 초과되었습니다 (Timeout).");
      }
      if (err instanceof TypeError) {
        const message =
          typeof navigator !== "undefined" && navigator.onLine === false
            ? "네트워크 연결이 오프라인 상태입니다. 인터넷 연결을 확인해주세요."
            : "PUBG API 연결이 차단되었거나 네트워크 오류가 발생했습니다. (CORS, 일시적 네트워크 오류 또는 브라우저 차단 확장 프로그램 확인)";
        throw new PubgNetworkError(message);
      }
      throw new PubgApiError(
        `PUBG API 통신 오류: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async validateApiKey(apiKey: string, shard = "steam"): Promise<boolean> {
    const cleaned = apiKey.trim();
    if (!cleaned) {
      throw new PubgAuthError("API key cannot be empty.", 401);
    }
    const url = `${PUBG_API_BASE}/shards/${encodeURIComponent(shard)}/seasons`;
    await this.requestJson(url, {
      apiKeyOverride: cleaned,
      useAuth: true,
      consumeRateLimit: true,
      sendAcceptHeader: true,
    });
    return true;
  }

  async getPlayersByNames(
    shard: string,
    names: string[],
  ): Promise<Record<string, PlayerLookupInfo>> {
    const cleaned = names.map((n) => n.trim()).filter(Boolean);
    if (cleaned.length === 0) return {};

    const encoded = cleaned.map((name) => encodeURIComponent(name)).join(",");
    const url = `${PUBG_API_BASE}/shards/${encodeURIComponent(shard)}/players?filter[playerNames]=${encoded}`;

    let payload: { data?: Array<Record<string, unknown>> };
    try {
      payload = await this.requestJson(url, {
        useAuth: true,
        consumeRateLimit: true,
        sendAcceptHeader: true,
      });
    } catch (err) {
      if (err instanceof PubgNotFoundError) {
        return {};
      }
      throw err;
    }

    const result: Record<string, PlayerLookupInfo> = {};
    for (const item of payload.data ?? []) {
      const accountId = typeof item.id === "string" ? item.id : "";
      const attrs = (item.attributes ?? {}) as Record<string, unknown>;
      const playerName = typeof attrs.name === "string" ? attrs.name : "";
      const rels = (item.relationships ?? {}) as Record<string, unknown>;
      const matchesObj = (rels.matches ?? {}) as Record<string, unknown>;
      const relMatches = Array.isArray(matchesObj.data) ? matchesObj.data : [];
      const matchIds = relMatches
        .map((m) => (m && typeof m === "object" ? (m as Record<string, unknown>).id : null))
        .filter((id): id is string => typeof id === "string" && id.length > 0);

      if (accountId && playerName) {
        result[playerName.toLowerCase()] = {
          account_id: accountId,
          name: playerName,
          match_ids: matchIds,
        };
      }
    }
    return result;
  }

  async getMatch(shard: string, matchId: string): Promise<Record<string, unknown>> {
    const cacheKey = `${shard}:${matchId}`;
    const cached = this.matchCache.get(cacheKey);
    if (cached !== undefined) {
      return cached;
    }

    let payload: Record<string, unknown>;
    try {
      payload = await this.requestJson<Record<string, unknown>>(
        buildCorsSafeMatchUrl(shard, matchId, "primary"),
        {
          useAuth: false,
          consumeRateLimit: true,
          sendAcceptHeader: true,
        },
      );
    } catch (err) {
      if (!(err instanceof PubgNetworkError)) {
        throw err;
      }
      payload = await this.requestJson<Record<string, unknown>>(
        buildCorsSafeMatchUrl(shard, matchId, "fallback"),
        {
          useAuth: false,
          consumeRateLimit: false,
          sendAcceptHeader: true,
        },
      );
    }

    if (this.matchCache.size >= this.maxCacheEntries) {
      const oldestKey = this.matchCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.matchCache.delete(oldestKey);
      }
    }
    this.matchCache.set(cacheKey, payload);
    return payload;
  }

  async getTelemetry(telemetryUrl: string): Promise<Array<Record<string, unknown>>> {
    // Send no custom headers on Telemetry CDN requests to avoid unnecessary CORS preflight
    const payload = await this.requestJson<unknown>(telemetryUrl, {
      useAuth: false,
      consumeRateLimit: false,
      sendAcceptHeader: false,
    });
    return Array.isArray(payload) ? (payload as Array<Record<string, unknown>>) : [];
  }

  getRateLimitStatus(): RateLimitStatus {
    const snap = this.rateLimiter.snapshot();
    return {
      limit: snap.limit,
      remaining: snap.remaining,
      reset_at: snap.resetAt,
      recent_requests_60s: snap.recentRequests60s,
      last_poll_at: this.lastPollAt,
      polling_active: this.pollingActive,
      last_error: this.lastError,
    };
  }
}
