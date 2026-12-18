import { useEffect, useState } from "react";
import { Calculator, FlaskConical, LogOut, Plus, ShieldCheck, Trophy } from "lucide-react";
import { api, formatScore, useControlSession } from "../api/client";
import { ApiKeyModal } from "../components/ApiKeyModal";
import { ManualControlModal } from "../components/ManualControlModal";
import { MatchHistoryList } from "../components/MatchHistoryList";
import { OverlayOptionsPanel } from "../components/OverlayOptionsPanel";
import { RuleConfigPanel } from "../components/RuleConfigPanel";
import { SessionControls } from "../components/SessionControls";
import { TeamConfigCard } from "../components/TeamConfigCard";
import { TopStatusBar } from "../components/TopStatusBar";
import type { MapInfo, RulePreset, StateEnvelope, TeamId } from "../types";

export function ControlPage({ initialDemo = false }: { initialDemo?: boolean }) {
  const { envelope, setEnvelope, connected, syncStatus, remainingSeconds, regenerateRoomId } =
    useControlSession();
  const [maps, setMaps] = useState<MapInfo[]>([]);
  const [presets, setPresets] = useState<RulePreset[]>([]);
  const [apiKeyModalOpen, setApiKeyModalOpen] = useState(false);
  const [manualModalTeam, setManualModalTeam] = useState<TeamId | null>(null);
  const [verifyingCaptains, setVerifyingCaptains] = useState(false);
  const [pollingNow, setPollingNow] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [toastError, setToastError] = useState<string | null>(null);
  const [verifyFeedback, setVerifyFeedback] = useState<string | null>(null);

  useEffect(() => {
    api.getMaps().then(setMaps).catch(() => {});
    api.getPresets().then(setPresets).catch(() => {});
  }, []);

  useEffect(() => {
    if (!initialDemo) return;
    setDemoBusy(true);
    api
      .enterDemoMode()
      .then((next) => {
        setEnvelope(next);
        setApiKeyModalOpen(false);
      })
      .catch(() => {})
      .finally(() => setDemoBusy(false));
  }, [initialDemo, setEnvelope]);

  // Auto-open API Key modal when missing or invalid (401), except in demo mode
  useEffect(() => {
    if (!envelope || envelope.demo_mode) return;
    if (envelope.api_key_status === "missing" || envelope.api_key_status === "invalid") {
      setApiKeyModalOpen(true);
    }
  }, [envelope?.api_key_status, envelope?.demo_mode]);

  const showError = (msg: string) => {
    setToastError(msg);
    window.setTimeout(() => setToastError(null), 5000);
  };

  const handleVerifyCaptains = async () => {
    setVerifyingCaptains(true);
    setVerifyFeedback(null);
    try {
      const res = await api.verifyCaptains();
      setEnvelope(res.envelope);
      const aRes = res.results.A;
      const bRes = res.results.B;
      const summary = [
        aRes ? `A팀: ${aRes.verified ? "확인됨" : aRes.reason ?? "실패"}` : null,
        bRes ? `B팀: ${bRes.verified ? "확인됨" : bRes.reason ?? "실패"}` : null,
      ]
        .filter(Boolean)
        .join(" / ");
      setVerifyFeedback(summary);
    } catch (err) {
      showError(err instanceof Error ? err.message : "팀장 계정 검증 실패");
    } finally {
      setVerifyingCaptains(false);
    }
  };

  const handlePollNow = async () => {
    setPollingNow(true);
    try {
      const next = await api.pollNow();
      setEnvelope(next);
    } catch (err) {
      showError(err instanceof Error ? err.message : "즉시 조회 실패");
    } finally {
      setPollingNow(false);
    }
  };

  const handleDemoAction = async (fn: () => Promise<StateEnvelope>, failMsg: string) => {
    setDemoBusy(true);
    try {
      const next = await fn();
      setEnvelope(next);
    } catch (err) {
      showError(err instanceof Error ? err.message : failMsg);
    } finally {
      setDemoBusy(false);
    }
  };

  const handleToggleDemoMode = async () => {
    setDemoBusy(true);
    try {
      if (envelope?.demo_mode) {
        const next = await api.exitDemoMode();
        setEnvelope(next);
      } else {
        const next = await api.enterDemoMode();
        setEnvelope(next);
        setApiKeyModalOpen(false);
      }
      const latestPresets = await api.getPresets();
      setPresets(latestPresets);
    } catch (err) {
      showError(err instanceof Error ? err.message : "데모 모드 전환 실패");
    } finally {
      setDemoBusy(false);
    }
  };

  if (!envelope) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center text-sm">
        세션 상태를 불러오는 중...
      </div>
    );
  }

  const { session } = envelope;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-12">
      <TopStatusBar
        envelope={envelope}
        sseConnected={connected}
        syncStatus={syncStatus}
        onOpenApiKeyModal={() => setApiKeyModalOpen(true)}
        onPollNow={handlePollNow}
        pollingNow={pollingNow}
        onRegenerateRoomId={regenerateRoomId}
        onToggleDemoMode={handleToggleDemoMode}
        demoBusy={demoBusy}
      />

      <main className="max-w-7xl mx-auto px-4 pt-5 space-y-5">
        {envelope.demo_mode && (
          <div className="rounded-2xl bg-indigo-950/75 border border-indigo-400/50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <FlaskConical className="w-5 h-5 text-indigo-300 shrink-0" />
              <div>
                <div className="text-xs font-extrabold text-indigo-200">
                  데모 테스트 모드 (PUBG API 미호출)
                </div>
                <div className="text-[11px] text-indigo-200/80">
                  4v4 가상 데이터로 동작하며 기존 저장 데이터는 변경되지 않습니다.
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={demoBusy}
                onClick={() => void handleDemoAction(api.demoNextMatch, "가상 매치 생성 실패")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-slate-950 text-xs font-black disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                + 가상 매치 1판 발생 (4v4)
              </button>
              <button
                type="button"
                disabled={demoBusy}
                onClick={() => void handleDemoAction(api.demoRecalculate, "규칙 재계산 실패")}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-indigo-400/40 text-xs font-bold text-indigo-100 disabled:opacity-50"
              >
                <Calculator className="w-3.5 h-3.5 text-indigo-300" />
                현재 규칙으로 기존 매치 재계산
              </button>
              <button
                type="button"
                disabled={demoBusy}
                onClick={() => void handleToggleDemoMode()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-950/70 hover:bg-rose-900 border border-rose-500/40 text-xs font-bold text-rose-100 disabled:opacity-50"
              >
                <LogOut className="w-3.5 h-3.5" />
                라이브 모드로 복귀
              </button>
            </div>
          </div>
        )}

        {toastError && (
          <div className="rounded-xl bg-rose-950/90 border border-rose-500/70 px-4 py-2.5 text-xs font-semibold text-rose-100">
            {toastError}
          </div>
        )}

        {/* Final Result Banner */}
        {session.status === "FINALIZED" && session.final_result && (
          <div className="rounded-2xl bg-gradient-to-r from-amber-500/20 via-slate-900 to-amber-500/20 border border-amber-400/60 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Trophy className="w-7 h-7 text-amber-400" />
              <div>
                <div className="text-xs font-bold text-amber-300">최종 결과 확정</div>
                <div className="text-lg font-black text-white">
                  {session.final_result.winner_team_id === "DRAW" ? "" : "승리: "}
                  {session.final_result.winner_display_name} (
                  {formatScore(session.final_result.team_a_score)} :{" "}
                  {formatScore(session.final_result.team_b_score)})
                </div>
                <div className="text-xs text-slate-300">{session.final_result.reason}</div>
              </div>
            </div>
          </div>
        )}

        {/* Timer & Session Lifecycle Controls */}
        <SessionControls
          session={session}
          remainingSeconds={remainingSeconds}
          onUpdate={setEnvelope}
          onError={showError}
        />

        {/* Batch Captain Verification Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900/60 border border-slate-800 px-4 py-2.5">
          <div className="text-xs text-slate-300">
            각 팀의 <strong>팀장 닉네임 1명</strong>만 저장한 뒤 일괄 검증하면, 첫 매치에서 팀원 전원을 자동으로 불러옵니다. (팀 카드에서 로스터 고정 ON/OFF 설정 가능)
            {verifyFeedback && <span className="ml-2 text-emerald-300 font-semibold">({verifyFeedback})</span>}
          </div>
          <button
            type="button"
            disabled={verifyingCaptains}
            onClick={handleVerifyCaptains}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4" />
            {verifyingCaptains ? "검증 중..." : "팀장 계정 검증"}
          </button>
        </div>

        {/* Team A & Team B Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <TeamConfigCard
            team={session.teams.A}
            onUpdate={setEnvelope}
            onOpenManualModal={(tid) => setManualModalTeam(tid)}
            onError={showError}
          />
          <TeamConfigCard
            team={session.teams.B}
            onUpdate={setEnvelope}
            onOpenManualModal={(tid) => setManualModalTeam(tid)}
            onError={showError}
          />
        </div>

        {/* OBS Overlay Detailed Display Options */}
        <OverlayOptionsPanel
          overlayOptions={session.overlay_options}
          rules={session.rules}
          onUpdate={setEnvelope}
          onError={showError}
        />

        {/* Match History & Exception Handling */}
        <MatchHistoryList
          matches={session.matches}
          ignoredMatches={session.ignored_matches}
          teams={session.teams}
          onUpdate={setEnvelope}
          onError={showError}
        />

        {/* Custom Rule Engine */}
        <RuleConfigPanel
          rules={session.rules}
          maps={maps}
          presets={presets}
          onUpdate={setEnvelope}
          onPresetsChange={setPresets}
          onError={showError}
        />
      </main>

      <footer className="max-w-7xl mx-auto px-4 mt-8 pt-4 border-t border-slate-800/80 text-[11px] text-slate-400 space-y-1.5 leading-relaxed">
        <p>
          본 서비스는 KRAFTON, Inc.와 제휴하거나 공식 후원·승인된 서비스가 아닌 비공식 팬 제작 도구입니다.
          {" "}PUBG: BATTLEGROUNDS and PUBG are registered trademarks or service marks of KRAFTON, Inc. Data provided by PUBG Developer API.
        </p>
        <p>
          입력한 PUBG API 키와 프리셋·세션 기록은 외부 서버로 전송·저장되지 않으며, 현재 사용 중인 브라우저에만 저장됩니다. 공용 PC에서는 사용 후 반드시 API 키를 삭제하세요.
        </p>
        <p>
          본 도구는 &ldquo;있는 그대로(AS-IS)&rdquo; 제공되며, PUBG API 지연·오류 등으로 인한 경기 집계 오차에 대해 제작자는 책임을 지지 않습니다.
          {" "}OBS 원격 동기화 연결 수립 시 PeerJS 시그널링 서버가 사용되며, 이 과정에서 API 키는 전송되지 않습니다.
        </p>
        <p className="pt-1">
          <a
            href="./THIRD-PARTY-LICENSES.txt"
            target="_blank"
            rel="noopener noreferrer"
            className="text-slate-300 hover:text-amber-300 underline underline-offset-2"
          >
            오픈소스 라이선스 고지
          </a>
        </p>
      </footer>

      <ApiKeyModal
        open={apiKeyModalOpen}
        canDismiss={
          Boolean(envelope.demo_mode) ||
          (envelope.api_key_status !== "missing" && envelope.api_key_status !== "invalid")
        }
        hasSavedKey={!envelope.demo_mode && Boolean(envelope.masked_api_key)}
        currentShard={session.shard}
        apikeyPath={envelope.apikey_path}
        onClose={() => setApiKeyModalOpen(false)}
        onSuccess={setEnvelope}
        onEnterDemoMode={() => void handleToggleDemoMode()}
      />

      <ManualControlModal
        open={manualModalTeam !== null}
        initialTeamId={manualModalTeam ?? "A"}
        maps={maps}
        onClose={() => setManualModalTeam(null)}
        onUpdate={setEnvelope}
      />
    </div>
  );
}
