import { useEffect, useState } from 'react';
import { Check, Copy, HardDrive, RefreshCw } from 'lucide-react';
import type { AutomationStrategy, StatusPayload } from '../../shared/types.ts';
import {
  formatBytes,
  formatCountdownUntil,
  formatDurationSince,
  formatRuntimeState,
  formatTimestamp,
} from '../lib/api.ts';
import { GamesPanel } from './GamesPanel.tsx';

interface OverviewViewProps {
  status: StatusPayload;
  busy: boolean;
  errorMessage: string | null;
  onAddGame: (input: {
    url: string;
    name?: string;
    enabled: boolean;
    strategyOverride: AutomationStrategy | null;
    autoStart: boolean;
  }) => Promise<boolean>;
  onUpdateGame: (
    id: string,
    patch: {
      url?: string;
      name?: string;
      enabled?: boolean;
      strategyOverride?: AutomationStrategy | null;
    }
  ) => Promise<boolean>;
  onToggleGame: (id: string, enabled: boolean) => Promise<void>;
  onDeleteGame: (id: string) => Promise<void>;
  onPlayGame: (id: string) => Promise<void>;
  onToggleAutomation: (enabled: boolean) => Promise<void>;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onRestart: () => Promise<void>;
  onRunProbe: () => Promise<void>;
  onNavigateDeployment: () => void;
}

export function OverviewView({
  status,
  busy,
  errorMessage,
  onAddGame,
  onUpdateGame,
  onToggleGame,
  onDeleteGame,
  onPlayGame,
  onToggleAutomation,
  onPause,
  onResume,
  onRestart,
  onRunProbe,
  onNavigateDeployment,
}: OverviewViewProps) {
  const { config, runtime, storage } = status;
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [screenshotNonce, setScreenshotNonce] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (runtime.lastScreenshotAt) {
      setScreenshotNonce(Date.now());
    }
  }, [runtime.lastScreenshotAt]);

  const stateMeta = formatRuntimeState(runtime.state);
  const hasEnabled = runtime.enabledGames > 0;

  async function handleCopyInstallHint() {
    try {
      await navigator.clipboard.writeText(runtime.browser.installHint);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  return (
    <div className="space-y-6">
      {/* Global 4-column summary metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Runtime State</div>
          <div className={`mt-1.5 text-lg font-semibold ${stateMeta.toneClass}`}>
            {stateMeta.label}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {config.settings.cycleEnabled
              ? `Cycle #${runtime.cycleNumber || 0} · ${config.settings.playDurationMinutes}m play / ${config.settings.idleDurationMinutes}m idle`
              : runtime.engineMode === 'playwright'
                ? 'Headless Chromium'
                : 'Reachability monitor'}
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Saved Games &amp; History</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-slate-900">
            {runtime.enabledGames} / {runtime.totalGames} enabled
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {runtime.totalCompletedSessions} completed · {runtime.totalGameplayHours.toFixed(2)}h played
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">
            {runtime.cyclePhase === 'playing'
              ? 'Play Time Remaining'
              : runtime.cyclePhase === 'idle'
                ? 'Idle Time Remaining'
                : 'Active / Next Game'}
          </div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-slate-900 truncate">
            {runtime.phaseEndsAt
              ? formatCountdownUntil(runtime.phaseEndsAt, nowMs)
              : runtime.activeGameName || runtime.nextGameName || '—'}
          </div>
          <div className="mt-1 text-xs text-slate-500 truncate">
            {runtime.nextGameName ? `Next: ${runtime.nextGameName}` : 'No game queued'}
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Server Resources</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-slate-900">
            {runtime.memoryRssMb.toFixed(1)} MB
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {runtime.browserPid
              ? `PID ${runtime.browserPid}`
              : runtime.browserConnected
                ? 'Chromium active'
                : 'Browser closed (0 MB)'}
            <span className="mx-1.5" aria-hidden="true">·</span>
            {formatDurationSince(runtime.serverStartedAt, nowMs)}
          </div>
        </div>
      </div>

      {/* Two-Column Operational Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Left: Active Scheduler Controls & Persistence */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between">
          <div>
            <div className="pb-5 border-b border-slate-200">
              <h2 className="text-base font-semibold text-slate-900">
                24/7 Multi-Game Scheduler
              </h2>
              <p className="mt-1 text-sm text-slate-600">
                Automatically rotates through enabled games one at a time, plays for {config.settings.playDurationMinutes} minutes, closes Chromium completely for {config.settings.idleDurationMinutes} minutes, and repeats continuously — even when this dashboard is closed.
              </p>
            </div>

            <dl className="mt-4 divide-y divide-slate-100 text-sm">
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Currently Active Game</dt>
                <dd className="font-semibold text-slate-900 text-right truncate max-w-[320px]">
                  {runtime.activeGameName || 'None active'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Next Scheduled Game</dt>
                <dd className="text-slate-800 text-right truncate max-w-[320px]">
                  {runtime.nextGameName || 'None queued'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Active Adapter</dt>
                <dd className="font-mono text-xs text-slate-800">
                  {runtime.activeGameAdapter || '—'}
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Gameplay Inputs Sent</dt>
                <dd className="font-mono tabular-nums text-slate-900">
                  {runtime.totalActionsSent.toLocaleString()} total ({runtime.sessionActionsSent.toLocaleString()} this session)
                </dd>
              </div>
              <div className="py-2.5 flex items-center justify-between gap-4">
                <dt className="text-slate-500">Restarts / Retries</dt>
                <dd className="font-mono tabular-nums text-slate-900">
                  {runtime.totalRestarts} restart{runtime.totalRestarts === 1 ? '' : 's'} · {runtime.consecutiveErrors}/{runtime.maxConsecutiveRetries} retries
                </dd>
              </div>
            </dl>

            {runtime.compatibilityIssue && (
              <div className="mt-4 px-4 py-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
                Compatibility issue: {runtime.compatibilityIssue}
              </div>
            )}

            <div className="mt-5 pt-4 border-t border-slate-200 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={busy || (!config.automationEnabled && !hasEnabled)}
                onClick={() => void onToggleAutomation(!config.automationEnabled)}
                className={`px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                  config.automationEnabled
                    ? 'bg-slate-900 text-white hover:bg-slate-800'
                    : 'bg-blue-700 text-white hover:bg-blue-800'
                }`}
              >
                {config.automationEnabled ? 'Stop' : 'Start'}
              </button>

              {config.automationEnabled && !config.paused && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onPause()}
                  className="px-3.5 py-2 text-sm font-medium text-amber-800 border border-amber-300 bg-amber-50 rounded-md hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  Pause
                </button>
              )}

              {config.automationEnabled && config.paused && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onResume()}
                  className="px-3.5 py-2 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                >
                  Resume
                </button>
              )}

              <button
                type="button"
                disabled={busy || !hasEnabled}
                onClick={() => void onRestart()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                <RefreshCw className="w-4 h-4" aria-hidden="true" />
                Restart Session
              </button>

              <button
                type="button"
                disabled={busy || runtime.totalGames === 0}
                onClick={() => void onRunProbe()}
                className="px-3.5 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
              >
                Check Now
              </button>
            </div>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-slate-500">
            <div className="inline-flex items-center gap-1.5 min-w-0">
              <HardDrive className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
              <span className="font-mono truncate">{storage.configPath}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0 tabular-nums">
              <span>{formatBytes(storage.configFileSizeBytes)}</span>
              <span aria-hidden="true">·</span>
              <span>{storage.backupExists ? 'Backup synced' : 'Backup pending'}</span>
            </div>
          </div>
        </section>

        {/* Right: Live Browser Viewport / Probe Diagnostics */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-6 flex flex-col">
          <div className="pb-5 border-b border-slate-200">
            <h2 className="text-base font-semibold text-slate-900">
              {runtime.engineMode === 'playwright'
                ? 'Live Browser Viewport'
                : 'Engine & Probe Diagnostics'}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {runtime.engineMode === 'playwright'
                ? 'Latest screenshot captured directly from headless Chromium.'
                : 'Live reachability checks running until Chromium is installed on the host.'}
            </p>
          </div>

          {runtime.engineMode === 'playwright' && runtime.hasScreenshot ? (
            <div className="mt-5 flex-1 flex flex-col gap-3">
              <div className="relative overflow-hidden rounded-md border border-slate-200 bg-slate-950 aspect-video">
                <img
                  src={`/api/screenshot?t=${screenshotNonce}`}
                  alt={`Live automated browser view of ${runtime.activeGameName || 'active game'}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                <span className="tabular-nums">
                  Captured {formatTimestamp(runtime.lastScreenshotAt)}
                </span>
                <span>
                  {runtime.frameCount} frame{runtime.frameCount === 1 ? '' : 's'}
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  Canvas {runtime.canvasDetected ? 'active' : 'pending'}
                </span>
              </div>
              <dl className="pt-2 border-t border-slate-100 divide-y divide-slate-100 text-xs">
                <div className="py-1.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-500">Start Control Clicked</dt>
                  <dd className="font-medium text-slate-900">
                    {runtime.startButtonClicked ? 'Yes' : 'Not required / pending'}
                  </dd>
                </div>
                <div className="py-1.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-500">Gameplay Response Verified</dt>
                  <dd
                    className={`font-medium ${runtime.gameplayVerified ? 'text-emerald-700' : 'text-slate-600'}`}
                  >
                    {runtime.gameplayVerified
                      ? `Yes (${runtime.canvasChangedCount} frame changes)`
                      : 'Awaiting visual delta'}
                  </dd>
                </div>
                <div className="py-1.5 flex items-center justify-between gap-3">
                  <dt className="text-slate-500">Last Action</dt>
                  <dd className="font-mono text-slate-800">{runtime.lastActionLabel || '—'}</dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="mt-5 flex-1 flex flex-col justify-between gap-5">
              <dl className="divide-y divide-slate-100 text-sm">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Chromium Binary</dt>
                  <dd
                    className={`font-medium ${runtime.browser.available ? 'text-emerald-700' : 'text-amber-700'}`}
                  >
                    {runtime.browser.available
                      ? `Available (${runtime.browser.source})`
                      : 'Not installed on host'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Last Action</dt>
                  <dd className="text-slate-900 font-medium text-right truncate max-w-[220px]">
                    {runtime.lastActionLabel || 'None yet'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Last HTTP Check</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    {runtime.lastProbe
                      ? runtime.lastProbe.reachable
                        ? `HTTP ${runtime.lastProbe.statusCode ?? 200} · ${runtime.lastProbe.latencyMs ?? 0}ms`
                        : runtime.lastProbe.error || 'Unreachable'
                      : '—'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Detected Page Title</dt>
                  <dd className="text-slate-900 text-right truncate max-w-[220px]">
                    {runtime.lastProbe?.detectedTitle || '—'}
                  </dd>
                </div>
              </dl>

              {!runtime.browser.available && (
                <div className="pt-4 border-t border-slate-200 space-y-2.5">
                  <div className="text-xs font-medium text-slate-800">
                    Enable full headless Chromium input automation on RAMYAM Cloud
                  </div>
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 border border-slate-200 rounded-md">
                    <code className="font-mono text-xs text-slate-800 truncate">
                      {runtime.browser.installHint}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyInstallHint()}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200/70 rounded transition-colors shrink-0"
                    >
                      {copiedCmd ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={onNavigateDeployment}
                    className="text-xs font-medium text-blue-700 hover:underline"
                  >
                    Open Dockerfile &amp; 24/7 deployment configs
                  </button>
                </div>
              )}

              {runtime.lastError && (
                <div className="px-3.5 py-2.5 text-xs text-red-800 bg-red-50 border border-red-200 rounded-md">
                  Last error: {runtime.lastError}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Multi-Game Library right on Overview */}
      <GamesPanel
        compactHeader
        status={status}
        busy={busy}
        errorMessage={errorMessage}
        onAddGame={onAddGame}
        onUpdateGame={onUpdateGame}
        onToggleGame={onToggleGame}
        onDeleteGame={onDeleteGame}
        onPlayGame={onPlayGame}
      />
    </div>
  );
}
