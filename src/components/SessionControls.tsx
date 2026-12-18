import { useEffect, useState } from "react";
import { Flag, Pause, Play, Plus, RotateCcw, Timer } from "lucide-react";
import { api, formatCountdown } from "../api/client";
import type { GameMode, SessionState, Shard, StateEnvelope } from "../types";

interface SessionControlsProps {
  session: SessionState;
  remainingSeconds: number;
  onUpdate: (env: StateEnvelope) => void;
  onError: (msg: string) => void;
}

export function SessionControls({
  session,
  remainingSeconds,
  onUpdate,
  onError,
}: SessionControlsProps) {
  const [shard, setShard] = useState<Shard>(session.shard);
  const [gameMode, setGameMode] = useState<GameMode>(session.game_mode);
  const [durationMinutes, setDurationMinutes] = useState<number>(session.duration_minutes);
  const [pollInterval, setPollInterval] = useState<number>(session.poll_interval_seconds);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setShard(session.shard);
    setGameMode(session.game_mode);
    setDurationMinutes(session.duration_minutes);
    setPollInterval(session.poll_interval_seconds);
  }, [session.shard, session.game_mode, session.duration_minutes, session.poll_interval_seconds]);

  const runAction = async (fn: () => Promise<StateEnvelope>) => {
    setBusy(true);
    try {
      const next = await fn();
      onUpdate(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : "요청 처리 중 오류가 발생했습니다.");
    } finally {
      setBusy(false);
    }
  };

  const handleSaveConfig = () =>
    runAction(() =>
      api.updateSessionConfig({
        shard,
        game_mode: gameMode,
        duration_minutes: Math.max(1, durationMinutes),
        poll_interval_seconds: Math.max(5, pollInterval),
      }),
    );

  const handleReset = () => {
    if (!window.confirm("진행 중인 매치 기록, 점수, 로스터 고정 상태를 모두 초기화하시겠습니까?")) {
      return;
    }
    void runAction(() => api.resetSession(true, true));
  };

  const isIdle = session.status === "IDLE";
  const isRunning = session.status === "RUNNING";
  const isPaused = session.status === "PAUSED";
  const isTimeOver = session.status === "TIME_OVER";
  const isFinalized = session.status === "FINALIZED";

  return (
    <section className="rounded-2xl bg-slate-900/80 border border-slate-800 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-amber-400">
            <Timer className="w-6 h-6" />
          </div>
          <div>
            <div className="text-xs font-semibold text-slate-400">
              세션 상태:{" "}
              <span className="font-bold text-white">
                {isIdle && "대기 중"}
                {isRunning && "진행 중"}
                {isPaused && "일시정지"}
                {isTimeOver && "시간 종료 · 막판 정산 대기"}
                {isFinalized && "최종 결과 확정"}
              </span>
            </div>
            <div className="font-mono text-3xl font-black text-white tabular-nums tracking-tight">
              {formatCountdown(remainingSeconds)}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {(isIdle || isFinalized) && (
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction(api.startSession)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black disabled:opacity-50"
            >
              <Play className="w-4 h-4 fill-current" />
              킬내기 시작
            </button>
          )}

          {isRunning && (
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction(api.pauseSession)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-black disabled:opacity-50"
            >
              <Pause className="w-4 h-4" />
              타이머 일시정지
            </button>
          )}

          {isPaused && (
            <button
              type="button"
              disabled={busy}
              onClick={() => runAction(api.resumeSession)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black disabled:opacity-50"
            >
              <Play className="w-4 h-4 fill-current" />
              타이머 재개
            </button>
          )}

          {(isRunning || isPaused || isTimeOver) && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => runAction(() => api.extendTimer(10))}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-100"
              >
                <Plus className="w-3.5 h-3.5 text-sky-400" />
                10분
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runAction(() => api.extendTimer(30))}
                className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-100"
              >
                <Plus className="w-3.5 h-3.5 text-sky-400" />
                30분
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => runAction(api.finalizeSession)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black disabled:opacity-50"
              >
                <Flag className="w-4 h-4" />
                최종 결과 확정
              </button>
            </>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-950/70 hover:bg-rose-900 border border-rose-700/60 text-xs font-bold text-rose-200 disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            전체 초기화
          </button>
        </div>
      </div>

      {/* Config Row */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-3 border-t border-slate-800/80 items-end">
        <div>
          <label className="block text-[11px] font-semibold text-slate-400 mb-1">플랫폼 샤드</label>
          <select
            value={shard}
            disabled={!isIdle}
            onChange={(e) => setShard(e.target.value as Shard)}
            className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
          >
            <option value="steam">steam</option>
            <option value="kakao">kakao</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-400 mb-1">게임 모드</label>
          <select
            value={gameMode}
            disabled={!isIdle}
            onChange={(e) => setGameMode(e.target.value as GameMode)}
            className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
          >
            <option value="squad">스쿼드 (4인)</option>
            <option value="duo">듀오 (2인)</option>
          </select>
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-400 mb-1">제한 시간 (분)</label>
          <input
            type="number"
            min={1}
            max={1440}
            value={durationMinutes}
            disabled={!isIdle}
            onChange={(e) => setDurationMinutes(Number(e.target.value) || 120)}
            className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
          />
        </div>

        <div>
          <label className="block text-[11px] font-semibold text-slate-400 mb-1">폴링 주기 (초)</label>
          <input
            type="number"
            min={5}
            max={300}
            value={pollInterval}
            onChange={(e) => setPollInterval(Number(e.target.value) || 15)}
            className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-xs text-white"
          />
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleSaveConfig}
          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-white"
        >
          진행 설정 적용
        </button>
      </div>
    </section>
  );
}
