import { useState } from "react";
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  FlaskConical,
  HelpCircle,
  KeyRound,
  RefreshCw,
  Shuffle,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { SyncStatusInfo } from "../engine/syncTransport";
import type { StateEnvelope } from "../types";

interface TopStatusBarProps {
  envelope: StateEnvelope;
  sseConnected: boolean;
  syncStatus: SyncStatusInfo;
  onOpenApiKeyModal: () => void;
  onPollNow: () => void;
  pollingNow: boolean;
  onRegenerateRoomId: () => Promise<string>;
  onToggleDemoMode: () => Promise<void>;
  demoBusy: boolean;
}

export function TopStatusBar({
  envelope,
  sseConnected,
  syncStatus,
  onOpenApiKeyModal,
  onPollNow,
  pollingNow,
  onRegenerateRoomId,
  onToggleDemoMode,
  demoBusy,
}: TopStatusBarProps) {
  const [copied, setCopied] = useState(false);
  const [showObsGuide, setShowObsGuide] = useState(false);
  const [rotatingRoom, setRotatingRoom] = useState(false);

  const basePageUrl = `${window.location.origin}${window.location.pathname}`;
  const overlayUrl = syncStatus.roomId
    ? `${basePageUrl}#/overlay?room=${encodeURIComponent(syncStatus.roomId)}`
    : `${basePageUrl}#/overlay`;

  const copyOverlayUrl = async () => {
    try {
      await navigator.clipboard.writeText(overlayUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard fallback ignored
    }
  };

  const handleRotateRoom = async () => {
    setRotatingRoom(true);
    try {
      await onRegenerateRoomId();
    } finally {
      setRotatingRoom(false);
    }
  };

  const keyBadge = (() => {
    if (envelope.demo_mode) {
      return { label: "데모 키", cls: "bg-indigo-500/20 text-indigo-300 border-indigo-500/40" };
    }
    switch (envelope.api_key_status) {
      case "valid":
        return { label: "API 연결됨", cls: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40" };
      case "loaded":
        return { label: "API 키 로드됨", cls: "bg-sky-500/20 text-sky-300 border-sky-500/40" };
      case "invalid":
        return { label: "키 오류 (401)", cls: "bg-rose-500/20 text-rose-300 border-rose-500/40" };
      default:
        return { label: "API 키 미설정", cls: "bg-amber-500/20 text-amber-300 border-amber-500/40" };
    }
  })();

  const syncLabel = (() => {
    if (syncStatus.p2pState === "ready") {
      return syncStatus.peerCount > 0
        ? `OBS ${syncStatus.peerCount}개 연결됨`
        : "OBS 연결 대기 중";
    }
    if (syncStatus.p2pState === "connecting") {
      return syncStatus.localSyncActive ? "동기화 준비 중 · 로컬 활성" : "동기화 준비 중";
    }
    if (syncStatus.localSyncActive) {
      return "로컬 동기화 활성";
    }
    return sseConnected ? "동기화 활성" : "동기화 오프라인";
  })();

  const rl = envelope.rate_limit;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950/90 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center text-amber-400 font-black">
            KR
          </div>
          <div>
            <h1 className="text-sm font-extrabold text-white tracking-tight">
              PUBG 킬내기
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                {sseConnected ? (
                  <>
                    <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-slate-300">{syncLabel}</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-3.5 h-3.5 text-rose-400" />
                    <span>{syncLabel}</span>
                  </>
                )}
              </span>
              <span>·</span>
              <span className="inline-flex items-center gap-1">
                <Activity className="w-3.5 h-3.5 text-sky-400" />
                RPM 한도: {rl.remaining}/{rl.limit}
              </span>
              {rl.last_poll_at && (
                <>
                  <span>·</span>
                  <span>
                    최근 조회:{" "}
                    {new Date(rl.last_poll_at).toLocaleTimeString("ko-KR", { hour12: false })}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* API Key Status */}
          <div className="flex items-center gap-2 rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5">
            <span className={`px-2 py-0.5 rounded border text-[11px] font-bold ${keyBadge.cls}`}>
              {keyBadge.label}
            </span>
            <span className="font-mono text-xs text-slate-300">
              {envelope.masked_api_key ?? "없음"}
            </span>
            <button
              type="button"
              onClick={onOpenApiKeyModal}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200"
            >
              <KeyRound className="w-3 h-3 text-amber-400" />
              API 키 변경
            </button>
          </div>

          {/* OBS URL Copy */}
          <div className="flex items-center gap-1 rounded-lg bg-slate-900 border border-slate-800 px-2.5 py-1.5">
            <span className="text-[11px] text-slate-400 font-semibold mr-1">OBS 오버레이:</span>
            <code className="text-[11px] text-sky-300 font-mono hidden xl:inline max-w-[230px] truncate">
              {overlayUrl}
            </code>
            <button
              type="button"
              onClick={copyOverlayUrl}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-sky-500/20 hover:bg-sky-500/30 text-[11px] font-bold text-sky-200"
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copied ? "복사됨" : "URL 복사"}
            </button>
            <button
              type="button"
              disabled={rotatingRoom}
              onClick={() => void handleRotateRoom()}
              title="새 방 코드(Room ID) 발급"
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-amber-300 disabled:opacity-50"
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>
            <a
              href={overlayUrl}
              target="_blank"
              rel="noreferrer"
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
              title="새 창에서 오버레이 미리보기"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={() => setShowObsGuide((prev) => !prev)}
              className={`p-1 rounded hover:bg-slate-800 ${
                showObsGuide ? "text-amber-300" : "text-slate-400 hover:text-white"
              }`}
              title="OBS 연결 안내"
            >
              <HelpCircle className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            disabled={demoBusy}
            onClick={() => void onToggleDemoMode()}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-bold disabled:opacity-50 ${
              envelope.demo_mode
                ? "bg-indigo-500/25 border-indigo-400/60 text-indigo-200 hover:bg-indigo-500/35"
                : "bg-slate-800 hover:bg-slate-700 border-slate-700 text-indigo-200"
            }`}
          >
            <FlaskConical className="w-3.5 h-3.5" />
            {envelope.demo_mode ? "데모 종료" : "데모 체험"}
          </button>

          <button
            type="button"
            onClick={onPollNow}
            disabled={pollingNow}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-100 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${pollingNow ? "animate-spin" : ""}`} />
            즉시 조회
          </button>
        </div>
      </div>

      {showObsGuide && (
        <div className="max-w-7xl mx-auto px-4 pb-3">
          <div className="rounded-xl bg-slate-900/95 border border-sky-500/40 px-4 py-3 text-xs text-slate-200 space-y-1.5">
            <div className="font-bold text-sky-300">
              OBS Studio 실시간 오버레이 연결 방법 (방 코드: <code className="text-amber-300">{syncStatus.roomId || "-"}</code>)
            </div>
            <div>
              <strong>방법 1 (크롬 / 별도 PC + OBS 브라우저 소스):</strong>{" "}
              위 <strong>URL 복사</strong> 버튼으로 복사한 주소를 OBS 브라우저 소스에 붙여넣으세요. 실시간으로 자동 동기화되며, 방송 중에는 이 탭을 열어두어야 합니다.
            </div>
            <div>
              <strong>방법 2 (OBS 내장 독):</strong>{" "}
              OBS 메뉴 <code className="text-slate-300">독(Docks) → 사용자 지정 브라우저 독</code>에 현재 주소를 등록하면 별도 연결 없이도 즉시 동기화됩니다.
            </div>
          </div>
        </div>
      )}

      {rl.last_error && (
        <div className="max-w-7xl mx-auto px-4 pb-2">
          <div className="rounded-lg bg-rose-950/70 border border-rose-500/50 px-3 py-1.5 text-xs text-rose-200">
            API 알림: {rl.last_error}
          </div>
        </div>
      )}
    </header>
  );
}
