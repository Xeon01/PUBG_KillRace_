import { useState } from "react";
import { ExternalLink, FlaskConical, KeyRound, ShieldCheck, Trash2, X } from "lucide-react";
import { api } from "../api/client";
import type { Shard, StateEnvelope } from "../types";

interface ApiKeyModalProps {
  open: boolean;
  canDismiss: boolean;
  hasSavedKey: boolean;
  currentShard: Shard;
  apikeyPath: string;
  onClose: () => void;
  onSuccess: (env: StateEnvelope) => void;
  onEnterDemoMode?: () => void;
}

export function ApiKeyModal({
  open,
  canDismiss,
  hasSavedKey,
  currentShard,
  apikeyPath,
  onClose,
  onSuccess,
  onEnterDemoMode,
}: ApiKeyModalProps) {
  const [apiKey, setApiKey] = useState("");
  const [shard, setShard] = useState<Shard>(currentShard);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!apiKey.trim()) {
      setError("PUBG API 키를 입력해주세요.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const next = await api.submitApiKey(apiKey.trim(), shard);
      setApiKey("");
      onSuccess(next);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "API 키 검증에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleClear = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const next = await api.clearApiKey();
      setApiKey("");
      onSuccess(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "저장된 키 삭제에 실패했습니다.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800 bg-slate-900/90">
          <div className="flex items-center gap-2.5">
            <KeyRound className="w-5 h-5 text-amber-400" />
            <h2 className="text-base font-bold text-white">PUBG API Key 설정 및 검증</h2>
          </div>
          {canDismiss && (
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">
            PUBG Developer Portal에서 발급받은 API Key를 입력하세요. 입력한 키는 외부 서버에 전송되지 않고 이 브라우저에만 저장됩니다.
          </p>

          <div className="rounded-xl bg-sky-950/35 border border-sky-500/40 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-sky-200">
                API 키가 없다면 공식 사이트에서 무료로 발급받을 수 있습니다.
              </span>
              <a
                href="https://developer.pubg.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-slate-950 text-[11px] font-black transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                PUBG Developer Portal에서 무료 발급받기
              </a>
            </div>
            <ol className="text-[11px] text-slate-300 space-y-0.5 list-decimal list-inside">
              <li>
                <code className="text-sky-300">developer.pubg.com</code> 로그인/회원가입
              </li>
              <li>
                <strong className="text-white">My Apps</strong>에서 새 앱 등록(
                <code className="text-slate-200">Register a New App</code> · 무료/분당 10회)
              </li>
              <li>발급된 API Key를 복사해 아래 입력창에 붙여넣기</li>
            </ol>
          </div>

          <div className="text-[11px] text-slate-400 bg-slate-950/70 border border-slate-800 rounded-lg px-3 py-2 break-all">
            저장 위치: {apikeyPath}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">검증 플랫폼 샤드</label>
            <select
              value={shard}
              onChange={(e) => setShard(e.target.value as Shard)}
              className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-400"
            >
              <option value="steam">steam (스팀/글로벌)</option>
              <option value="kakao">kakao (카카오 배그)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1.5">PUBG API Key</label>
            <textarea
              rows={3}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9..."
              className="w-full rounded-lg bg-slate-950 border border-slate-700 px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
            />
          </div>

          {error && (
            <div className="rounded-lg bg-rose-950/70 border border-rose-500/60 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex flex-wrap items-center gap-2">
              {onEnterDemoMode && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    onEnterDemoMode();
                    onClose();
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-400/50 text-indigo-200"
                >
                  <FlaskConical className="w-3.5 h-3.5" />
                  데모 모드로 먼저 체험하기
                </button>
              )}
              {hasSavedKey && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleClear()}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-semibold bg-rose-950/70 hover:bg-rose-900 border border-rose-700/60 text-rose-200"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  저장된 키 삭제
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              {canDismiss && (
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-300 bg-slate-800 hover:bg-slate-700"
                >
                  취소
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-bold bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" />
                {submitting ? "검증 중..." : "검증 및 저장"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
