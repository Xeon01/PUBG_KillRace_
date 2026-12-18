import { useState } from "react";
import { PlusCircle, X } from "lucide-react";
import { api } from "../api/client";
import type { MapInfo, StateEnvelope, TeamId } from "../types";

interface ManualControlModalProps {
  open: boolean;
  initialTeamId: TeamId;
  maps: MapInfo[];
  onClose: () => void;
  onUpdate: (env: StateEnvelope) => void;
}

export function ManualControlModal({
  open,
  initialTeamId,
  maps,
  onClose,
  onUpdate,
}: ManualControlModalProps) {
  const [tab, setTab] = useState<"match" | "adjust">("match");
  const [teamId, setTeamId] = useState<TeamId>(initialTeamId);
  const [mapCode, setMapCode] = useState<string>("Baltic_Main");
  const [rank, setRank] = useState<number>(1);
  const [kills, setKills] = useState<number>(5);
  const [botKills, setBotKills] = useState<number>(0);
  const [deaths, setDeaths] = useState<number>(0);
  const [survivorsCount, setSurvivorsCount] = useState<number>(4);
  const [note, setNote] = useState<string>("");

  const [delta, setDelta] = useState<number>(1);
  const [reason, setReason] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmitMatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const next = await api.addManualMatch({
        team_id: teamId,
        map_code: mapCode,
        rank,
        kills,
        bot_kills: Math.min(kills, Math.max(0, botKills)),
        deaths,
        survivors_count: rank === 1 ? survivorsCount : 0,
        note: note.trim() || undefined,
      });
      onUpdate(next);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "수동 매치 추가 실패");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const next = await api.adjustScore(teamId, delta, reason || "관리자 수동 보정");
      onUpdate(next);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "점수 보정 실패");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-800">
          <div className="flex items-center gap-2">
            <PlusCircle className="w-5 h-5 text-amber-400" />
            <h2 className="text-sm font-extrabold text-white">수동 매치 입력 / 점수 보정</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex border-b border-slate-800 bg-slate-950/60 text-xs font-bold">
          <button
            type="button"
            onClick={() => setTab("match")}
            className={`flex-1 py-2.5 ${
              tab === "match"
                ? "text-amber-300 border-b-2 border-amber-400 bg-slate-900"
                : "text-slate-400"
            }`}
          >
            수동 매치 결과 입력
          </button>
          <button
            type="button"
            onClick={() => setTab("adjust")}
            className={`flex-1 py-2.5 ${
              tab === "adjust"
                ? "text-amber-300 border-b-2 border-amber-400 bg-slate-900"
                : "text-slate-400"
            }`}
          >
            임의 점수 가감 (+/-)
          </button>
        </div>

        {tab === "match" ? (
          <form onSubmit={handleSubmitMatch} className="p-5 space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">대상 팀</label>
                <select
                  value={teamId}
                  onChange={(e) => setTeamId(e.target.value as TeamId)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white"
                >
                  <option value="A">TEAM A</option>
                  <option value="B">TEAM B</option>
                </select>
              </div>
              <div>
                <label className="block text-slate-400 mb-1">맵</label>
                <select
                  value={mapCode}
                  onChange={(e) => setMapCode(e.target.value)}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white"
                >
                  {maps.map((m) => (
                    <option key={m.code} value={m.code}>
                      {m.label} ({m.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-slate-400 mb-1">최종 순위</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={rank}
                  onChange={(e) => setRank(Number(e.target.value))}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">팀 합산 킬</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={kills}
                  onChange={(e) => {
                    const nextKills = Math.max(0, Number(e.target.value));
                    setKills(nextKills);
                    if (botKills > nextKills) setBotKills(nextKills);
                  }}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">이 중 봇 킬</label>
                <input
                  type="number"
                  min={0}
                  max={kills}
                  value={botKills}
                  onChange={(e) =>
                    setBotKills(Math.min(kills, Math.max(0, Number(e.target.value) || 0)))
                  }
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-slate-400 mb-1">팀원 사망 횟수</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={deaths}
                  onChange={(e) => setDeaths(Number(e.target.value))}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white"
                />
              </div>
              <div>
                <label className="block text-slate-400 mb-1">치킨 시 생존 인원</label>
                <input
                  type="number"
                  min={0}
                  max={8}
                  disabled={rank !== 1}
                  value={survivorsCount}
                  onChange={(e) => setSurvivorsCount(Number(e.target.value))}
                  className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white disabled:opacity-40"
                />
              </div>
            </div>

            <div>
              <label className="block text-slate-400 mb-1">메모 (선택)</label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="API 지연으로 수동 정산 등"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white"
              />
            </div>

            {error && <div className="text-rose-300">{error}</div>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold"
              >
                규칙 적용하여 추가
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSubmitAdjust} className="p-5 space-y-3 text-xs">
            <div>
              <label className="block text-slate-400 mb-1">대상 팀</label>
              <select
                value={teamId}
                onChange={(e) => setTeamId(e.target.value as TeamId)}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white"
              >
                <option value="A">TEAM A</option>
                <option value="B">TEAM B</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-400 mb-1">보정 점수 (음수 가능)</label>
              <input
                type="number"
                step="0.5"
                value={delta}
                onChange={(e) => setDelta(Number(e.target.value))}
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="block text-slate-400 mb-1">보정 사유</label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="페널티 조정 / 보너스 지급 등"
                className="w-full rounded-lg bg-slate-950 border border-slate-700 px-2.5 py-1.5 text-white"
              />
            </div>

            {error && <div className="text-rose-300">{error}</div>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300"
              >
                취소
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold"
              >
                보정 적용
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
