import { useEffect, useState, type FormEvent } from 'react';
import type { AutomationSettings, AutomationStrategy } from '../../shared/types.ts';

interface AutomationViewProps {
  settings: AutomationSettings;
  busy: boolean;
  onSaveSettings: (next: AutomationSettings) => Promise<boolean>;
}

const STRATEGIES: { id: AutomationStrategy; label: string; detail: string }[] = [
  {
    id: 'casual-arcade',
    label: 'Casual Arcade',
    detail: 'Balanced arrow keys, spacebar taps, and safe center-area canvas clicks.',
  },
  {
    id: 'action-wasd',
    label: 'Action WASD',
    detail: 'Held directional movement keys (W/A/S/D) with periodic spacebar triggers.',
  },
  {
    id: 'pointer-sweep',
    label: 'Pointer Sweep',
    detail: 'Smooth mouse sweeps and clicks suited for puzzle, clicker, and drag HTML5 games.',
  },
  {
    id: 'idle-keepalive',
    label: 'Idle Keepalive',
    detail: 'Low-frequency pointer nudges designed to keep idle/tycoon tabs active 24/7.',
  },
];

const VIEWPORT_PRESETS = [
  { label: '1280 × 720 (HD)', width: 1280, height: 720 },
  { label: '1366 × 768 (Laptop)', width: 1366, height: 768 },
  { label: '1920 × 1080 (Full HD)', width: 1920, height: 1080 },
  { label: '960 × 540 (Low Memory)', width: 960, height: 540 },
];

export function AutomationView({ settings, busy, onSaveSettings }: AutomationViewProps) {
  const [draft, setDraft] = useState<AutomationSettings>(settings);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const ok = await onSaveSettings(draft);
    if (ok) {
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 3000);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="pb-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Continuous Duty Cycle (Play / Idle)
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Alternates continuously between active headless gameplay and closing Chromium completely during cooldown. Production default: 30 minutes playing, 30 minutes idle.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={draft.cycleEnabled}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, cycleEnabled: e.target.checked }))
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            Enabled
          </label>
        </div>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-5 max-w-lg">
          <div>
            <label htmlFor="play-minutes" className="block text-sm font-medium text-slate-800">
              PLAYING Duration (minutes)
            </label>
            <input
              id="play-minutes"
              type="number"
              min={1}
              max={240}
              disabled={!draft.cycleEnabled}
              value={draft.playDurationMinutes}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  playDurationMinutes: Number(e.target.value) || 30,
                }))
              }
              className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 disabled:bg-slate-100"
            />
          </div>

          <div>
            <label htmlFor="idle-minutes" className="block text-sm font-medium text-slate-800">
              IDLE Duration (minutes)
            </label>
            <input
              id="idle-minutes"
              type="number"
              min={1}
              max={240}
              disabled={!draft.cycleEnabled}
              value={draft.idleDurationMinutes}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  idleDurationMinutes: Number(e.target.value) || 30,
                }))
              }
              className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700 disabled:bg-slate-100"
            />
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="pb-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Input Automation Strategy</h2>
          <p className="mt-1 text-sm text-slate-600">
            Choose how the headless Chromium session interacts with the saved HTML5 game canvas.
          </p>
        </div>

        <div className="mt-5 grid grid-cols-1 md:grid-cols-2 gap-3">
          {STRATEGIES.map((item) => {
            const active = draft.strategy === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, strategy: item.id }))}
                className={`text-left px-4 py-3.5 rounded-md border transition-colors ${
                  active
                    ? 'border-blue-700 bg-blue-50/50'
                    : 'border-slate-200 bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900">{item.label}</span>
                  {active && (
                    <span className="text-xs font-medium text-blue-700">Selected</span>
                  )}
                </div>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">{item.detail}</p>
              </button>
            );
          })}
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="pb-4 border-b border-slate-200">
          <h2 className="text-base font-semibold text-slate-900">Timing &amp; Browser Parameters</h2>
          <p className="mt-1 text-sm text-slate-600">
            Tune action cadence, reachability probe intervals, and periodic session rotation for stable 24/7 memory usage.
          </p>
        </div>

        <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          <div>
            <label htmlFor="action-interval" className="block text-sm font-medium text-slate-800">
              Action Interval (ms)
            </label>
            <input
              id="action-interval"
              type="number"
              min={800}
              max={60000}
              step={100}
              value={draft.actionIntervalMs}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, actionIntervalMs: Number(e.target.value) || 3500 }))
              }
              className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
            <p className="mt-1 text-xs text-slate-500">Randomized ±15–25% between inputs.</p>
          </div>

          <div>
            <label htmlFor="probe-interval" className="block text-sm font-medium text-slate-800">
              Health Probe Interval (sec)
            </label>
            <input
              id="probe-interval"
              type="number"
              min={10}
              max={3600}
              value={draft.probeIntervalSeconds}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  probeIntervalSeconds: Number(e.target.value) || 30,
                }))
              }
              className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
            <p className="mt-1 text-xs text-slate-500">Used when running reachability checks.</p>
          </div>

          <div>
            <label htmlFor="session-rotation" className="block text-sm font-medium text-slate-800">
              Browser Rotation (minutes)
            </label>
            <input
              id="session-rotation"
              type="number"
              min={5}
              max={1440}
              value={draft.sessionRotationMinutes}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  sessionRotationMinutes: Number(e.target.value) || 60,
                }))
              }
              className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
            <p className="mt-1 text-xs text-slate-500">Recycles Chromium cleanly to avoid leaks.</p>
          </div>

          <div>
            <label
              htmlFor="screenshot-interval"
              className="block text-sm font-medium text-slate-800"
            >
              Screenshot Interval (sec)
            </label>
            <input
              id="screenshot-interval"
              type="number"
              min={5}
              max={300}
              value={draft.screenshotIntervalSeconds}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  screenshotIntervalSeconds: Number(e.target.value) || 15,
                }))
              }
              className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <div>
            <label htmlFor="max-retries" className="block text-sm font-medium text-slate-800">
              Fast Retries Before Backoff
            </label>
            <input
              id="max-retries"
              type="number"
              min={1}
              max={15}
              value={draft.maxRetriesBeforeBackoff}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  maxRetriesBeforeBackoff: Number(e.target.value) || 3,
                }))
              }
              className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>

          <div>
            <label htmlFor="viewport-preset" className="block text-sm font-medium text-slate-800">
              Browser Viewport Size
            </label>
            <select
              id="viewport-preset"
              value={`${draft.viewportWidth}x${draft.viewportHeight}`}
              onChange={(e) => {
                const [w, h] = e.target.value.split('x').map(Number);
                if (w && h) {
                  setDraft((prev) => ({ ...prev, viewportWidth: w, viewportHeight: h }));
                }
              }}
              className="mt-1.5 w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            >
              {VIEWPORT_PRESETS.map((preset) => (
                <option key={preset.label} value={`${preset.width}x${preset.height}`}>
                  {preset.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-6 pt-5 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-4">
          <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.autoClickStart}
              onChange={(e) => setDraft((prev) => ({ ...prev, autoClickStart: e.target.checked }))}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            <span>Auto-click Play / Start / Continue buttons</span>
          </label>

          <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.muteAudio}
              onChange={(e) => setDraft((prev) => ({ ...prev, muteAudio: e.target.checked }))}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            <span>Mute browser audio in headless mode</span>
          </label>

          <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.autoRestartOnError}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, autoRestartOnError: e.target.checked }))
              }
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            <span>Automatically recover after crashes</span>
          </label>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-6">
        <div className="pb-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Operating Schedule</h2>
            <p className="mt-1 text-sm text-slate-600">
              Leave disabled to run continuously 24/7, or restrict execution to a daily server-local window.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={draft.schedule.enabled}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  schedule: { ...prev.schedule, enabled: e.target.checked },
                }))
              }
              className="h-4 w-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            Enable window
          </label>
        </div>

        {draft.schedule.enabled && (
          <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-5 max-w-lg">
            <div>
              <label htmlFor="start-hour" className="block text-sm font-medium text-slate-800">
                Start Hour (0–23)
              </label>
              <input
                id="start-hour"
                type="number"
                min={0}
                max={23}
                value={draft.schedule.startHour}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    schedule: { ...prev.schedule, startHour: Number(e.target.value) || 0 },
                  }))
                }
                className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>

            <div>
              <label htmlFor="end-hour" className="block text-sm font-medium text-slate-800">
                End Hour (1–24)
              </label>
              <input
                id="end-hour"
                type="number"
                min={1}
                max={24}
                value={draft.schedule.endHour}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    schedule: { ...prev.schedule, endHour: Number(e.target.value) || 24 },
                  }))
                }
                className="mt-1.5 w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-4">
        <div className="text-sm text-emerald-700 font-medium">
          {savedNotice ? 'Settings persisted to config.json.' : ''}
        </div>
        <button
          type="submit"
          disabled={busy}
          className="px-5 py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
        >
          {busy ? 'Saving…' : 'Save Settings'}
        </button>
      </div>
    </form>
  );
}
