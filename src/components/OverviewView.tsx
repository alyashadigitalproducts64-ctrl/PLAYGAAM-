import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  HardDrive,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { StatusPayload } from '../../shared/types.ts';
import {
  formatBytes,
  formatCountdownUntil,
  formatDurationSince,
  formatRuntimeState,
  formatTimestamp,
  isSafeHttpHref,
} from '../lib/api.ts';

interface OverviewViewProps {
  status: StatusPayload;
  busy: boolean;
  errorMessage: string | null;
  onSaveUrl: (url: string, label: string, autoEnable: boolean) => Promise<boolean>;
  onRemoveUrl: () => Promise<void>;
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
  onSaveUrl,
  onRemoveUrl,
  onToggleAutomation,
  onPause,
  onResume,
  onRestart,
  onRunProbe,
  onNavigateDeployment,
}: OverviewViewProps) {
  const { config, runtime, storage } = status;
  const [urlInput, setUrlInput] = useState(config.gameUrl ?? '');
  const [labelInput, setLabelInput] = useState(config.gameLabel ?? '');
  const [autoEnableOnSave, setAutoEnableOnSave] = useState(
    config.gameUrl ? config.automationEnabled : true
  );
  const [isEditing, setIsEditing] = useState(!config.gameUrl);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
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

  useEffect(() => {
    if (!config.gameUrl) {
      setIsEditing(true);
      setUrlInput('');
      setLabelInput('');
      setConfirmingRemove(false);
    } else if (!isEditing) {
      setUrlInput(config.gameUrl);
      setLabelInput(config.gameLabel);
    }
  }, [config.gameUrl, config.gameLabel, isEditing]);

  const stateMeta = formatRuntimeState(runtime.state);
  const safeHref = isSafeHttpHref(config.gameUrl) ? config.gameUrl! : null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const ok = await onSaveUrl(urlInput.trim(), labelInput.trim(), autoEnableOnSave);
    if (ok) {
      setIsEditing(false);
      setConfirmingRemove(false);
    }
  }

  async function handleCopyInstallHint() {
    try {
      await navigator.clipboard.writeText(runtime.browser.installHint);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  }

  return (
    <div className="space-y-6">
      {/* Top 4-column summary metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Runtime State</div>
          <div className={`mt-1.5 text-lg font-semibold ${stateMeta.toneClass}`}>
            {stateMeta.label}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {config.settings.cycleEnabled
              ? `Cycle #${runtime.cycleNumber || 1} · ${config.settings.playDurationMinutes}m play / ${config.settings.idleDurationMinutes}m idle`
              : runtime.engineMode === 'playwright'
                ? 'Headless Chromium'
                : 'Reachability monitor'}
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">
            {runtime.cyclePhase === 'playing'
              ? 'Play Time Remaining'
              : runtime.cyclePhase === 'idle'
                ? 'Idle Time Remaining'
                : 'Gameplay Inputs Sent'}
          </div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-slate-900">
            {runtime.phaseEndsAt
              ? formatCountdownUntil(runtime.phaseEndsAt, nowMs)
              : runtime.totalActionsSent.toLocaleString()}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {runtime.totalActionsSent.toLocaleString()} total actions · {runtime.canvasChangedCount} frame changes
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Server Resources</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-slate-900">
            {runtime.memoryRssMb.toFixed(1)} MB
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {runtime.browserPid
              ? `Chromium PID ${runtime.browserPid}`
              : runtime.browserConnected
                ? 'Chromium process active'
                : 'Browser closed (0 MB)'}
          </div>
        </div>

        <div className="px-5 py-4">
          <div className="text-xs font-medium text-slate-500">Server Uptime</div>
          <div className="mt-1.5 text-lg font-semibold font-mono tabular-nums text-slate-900">
            {formatDurationSince(runtime.serverStartedAt, nowMs)}
          </div>
          <div className="mt-1 text-xs text-slate-500 tabular-nums">
            {runtime.totalRestarts} restart{runtime.totalRestarts === 1 ? '' : 's'} · {runtime.consecutiveErrors}/{runtime.maxConsecutiveRetries} retries
          </div>
        </div>
      </div>

      {/* Primary Two-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Left: Game URL Management */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-start justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <h2 className="text-base font-semibold text-slate-900">Game URL Management</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Saved permanently to <span className="font-mono text-xs text-slate-800">config.json</span> and loaded automatically after every server restart.
                </p>
              </div>
              {config.gameUrl && !isEditing && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlInput(config.gameUrl ?? '');
                    setLabelInput(config.gameLabel ?? '');
                    setAutoEnableOnSave(config.automationEnabled);
                    setIsEditing(true);
                    setConfirmingRemove(false);
                  }}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                >
                  Update Game URL
                </button>
              )}
            </div>

            {errorMessage && (
              <div
                role="alert"
                className="mt-4 px-4 py-3 text-sm text-red-800 bg-red-50 border border-red-200 rounded-md"
              >
                {errorMessage}
              </div>
            )}

            {/* Currently Saved Game Summary */}
            {config.gameUrl && !isEditing ? (
              <div className="mt-5 space-y-5">
                <div>
                  <div className="text-xs font-medium text-slate-500">Currently Saved Game URL</div>
                  <div className="mt-1.5 flex items-center justify-between gap-3 py-3 px-4 bg-slate-50 border border-slate-200 rounded-md">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {config.gameLabel || 'Saved Game'}
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-slate-700 truncate">
                        {config.gameUrl}
                      </div>
                    </div>
                    {safeHref && (
                      <a
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 bg-white rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        Open
                        <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                    <span>{config.platform || 'Web Game'}</span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">Saved {formatTimestamp(config.urlSavedAt)}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {config.settings.schedule.enabled
                        ? `Scheduled ${String(config.settings.schedule.startHour).padStart(2, '0')}:00–${String(config.settings.schedule.endHour).padStart(2, '0')}:00`
                        : '24/7 continuous schedule'}
                    </span>
                  </div>
                </div>

                {/* Controls row */}
                <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      disabled={busy}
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
                      disabled={busy}
                      onClick={() => void onRestart()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      <RefreshCw className="w-4 h-4" aria-hidden="true" />
                      Restart Session
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onRunProbe()}
                      className="px-3.5 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      Check Now
                    </button>
                  </div>

                  {!confirmingRemove ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmingRemove(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-red-700 hover:bg-red-50 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                      Remove Game URL
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-red-700 font-medium">Remove permanently?</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          await onRemoveUrl();
                          setConfirmingRemove(false);
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-white bg-red-700 rounded-md hover:bg-red-800 transition-colors whitespace-nowrap shrink-0"
                      >
                        Confirm Remove
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmingRemove(false)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              /* Input Form (Save or Update) */
              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                <div>
                  <label
                    htmlFor="game-url-input"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Game URL
                  </label>
                  <input
                    id="game-url-input"
                    type="url"
                    required
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://playgama.com/game/your-game"
                    className="mt-1.5 w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                  <p className="mt-1.5 text-xs text-slate-500">
                    Supports Playgama and compatible HTML5 web game pages using http:// or https://.
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="game-label-input"
                    className="block text-sm font-medium text-slate-800"
                  >
                    Display Label <span className="font-normal text-slate-500">(optional)</span>
                  </label>
                  <input
                    id="game-label-input"
                    type="text"
                    maxLength={120}
                    value={labelInput}
                    onChange={(e) => setLabelInput(e.target.value)}
                    placeholder="Derived automatically from the URL if left blank"
                    className="mt-1.5 w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                  />
                </div>

                <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={autoEnableOnSave}
                    onChange={(e) => setAutoEnableOnSave(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                  />
                  <span>
                    Enable 24/7 automation immediately after saving
                  </span>
                </label>

                <div className="pt-2 flex flex-wrap items-center gap-3">
                  <button
                    type="submit"
                    disabled={busy || !urlInput.trim()}
                    className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    {busy
                      ? 'Validating & Saving…'
                      : config.gameUrl
                        ? 'Update Game URL'
                        : 'Save Game'}
                  </button>
                  {config.gameUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        setUrlInput(config.gameUrl ?? '');
                        setLabelInput(config.gameLabel ?? '');
                        setIsEditing(false);
                      }}
                      className="px-4 py-2.5 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>

          {/* Storage integrity footer inside card */}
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

        {/* Right: Live Viewport / Probe Diagnostics */}
        <section className="xl:col-span-5 bg-white border border-slate-200 rounded-lg p-6 flex flex-col">
          <div className="flex items-start justify-between gap-3 pb-5 border-b border-slate-200">
            <div>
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
          </div>

          {runtime.engineMode === 'playwright' && runtime.hasScreenshot ? (
            <div className="mt-5 flex-1 flex flex-col gap-3">
              <div className="relative overflow-hidden rounded-md border border-slate-200 bg-slate-950 aspect-video">
                <img
                  src={`/api/screenshot?t=${screenshotNonce}`}
                  alt={`Live automated browser view of ${config.gameLabel || 'saved game'}`}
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
                  <dd className={`font-medium ${runtime.gameplayVerified ? 'text-emerald-700' : 'text-slate-600'}`}>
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
              {/* Structured Probe Facts */}
              <dl className="divide-y divide-slate-100 text-sm">
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Chromium Binary</dt>
                  <dd className={`font-medium ${runtime.browser.available ? 'text-emerald-700' : 'text-amber-700'}`}>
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
                  <dt className="text-slate-500">HTML5 Game Markers</dt>
                  <dd className="text-slate-900">
                    {runtime.lastProbe
                      ? runtime.lastProbe.hasCanvasOrIframe
                        ? 'Canvas / iframe detected'
                        : 'Not detected yet'
                      : '—'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Detected Page Title</dt>
                  <dd className="text-slate-900 text-right truncate max-w-[220px]">
                    {runtime.lastProbe?.detectedTitle || '—'}
                  </dd>
                </div>
                <div className="py-2.5 flex items-center justify-between gap-4">
                  <dt className="text-slate-500">Next Scheduled Cycle</dt>
                  <dd className="font-mono tabular-nums text-xs text-slate-700">
                    {formatTimestamp(runtime.nextCycleAt)}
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
    </div>
  );
}
