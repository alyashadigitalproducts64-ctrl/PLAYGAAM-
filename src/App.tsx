import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Activity,
  Gamepad2,
  Library,
  Menu,
  Server,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  AutomationSettings,
  AutomationStrategy,
  DeploymentFileInfo,
  LogEntry,
  SessionRecord,
  StatusPayload,
} from '../shared/types.ts';
import {
  addGameApi,
  ApiError,
  clearLogsApi,
  deleteGameApi,
  fetchDeploymentFilesApi,
  fetchHistoryApi,
  fetchLogsApi,
  fetchStatus,
  getAccessToken,
  pauseAutomationApi,
  playGameApi,
  restartAutomationApi,
  resumeAutomationApi,
  runProbeApi,
  setAccessToken,
  setAutomationEnabledApi,
  toggleGameApi,
  updateGameApi,
  updateSettingsApi,
} from './lib/api.ts';
import { AutomationView } from './components/AutomationView.tsx';
import { DeploymentView } from './components/DeploymentView.tsx';
import { GamesPanel } from './components/GamesPanel.tsx';
import { LogsView } from './components/LogsView.tsx';
import { OverviewView } from './components/OverviewView.tsx';

type NavTab = 'overview' | 'games' | 'automation' | 'logs' | 'deployment';

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Gamepad2 }[] = [
  { id: 'overview', label: 'Overview', icon: Gamepad2 },
  { id: 'games', label: 'Games', icon: Library },
  { id: 'automation', label: 'Automation', icon: SlidersHorizontal },
  { id: 'logs', label: 'Activity Logs', icon: Activity },
  { id: 'deployment', label: 'Deployment', icon: Server },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [deploymentFiles, setDeploymentFiles] = useState<DeploymentFileInfo[]>([]);

  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [tokenInput, setTokenInput] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [statusData, logsData, historyData, deployData] = await Promise.all([
        fetchStatus(),
        fetchLogsApi('all'),
        fetchHistoryApi(),
        fetchDeploymentFilesApi(),
      ]);
      setStatus(statusData);
      setLogs(logsData.logs);
      setSessions(historyData.sessions);
      setDeploymentFiles(deployData.files);
      setAuthRequired(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthRequired(true);
      } else {
        setErrorMessage(err instanceof Error ? err.message : 'Unable to reach automation backend.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Real-time Server-Sent Events subscription
  useEffect(() => {
    if (authRequired || getAccessToken()) {
      return;
    }
    const source = new EventSource('/api/events');
    const onStatus = (event: MessageEvent) => {
      try {
        const next = JSON.parse(event.data) as StatusPayload;
        setStatus(next);
      } catch {
        // Ignore malformed event
      }
    };
    const onLog = (event: MessageEvent) => {
      try {
        const entry = JSON.parse(event.data) as LogEntry;
        setLogs((prev) => [entry, ...prev].slice(0, 300));
      } catch {
        // Ignore malformed event
      }
    };
    source.addEventListener('status', onStatus);
    source.addEventListener('log', onLog);
    return () => {
      source.removeEventListener('status', onStatus);
      source.removeEventListener('log', onLog);
      source.close();
    };
  }, [authRequired]);

  // Lightweight fallback polling for session history and token-protected setups
  useEffect(() => {
    if (authRequired) return;
    const interval = setInterval(() => {
      void fetchHistoryApi()
        .then((res) => setSessions(res.sessions))
        .catch(() => undefined);
      if (getAccessToken()) {
        void fetchStatus()
          .then((res) => setStatus(res))
          .catch(() => undefined);
        void fetchLogsApi('all')
          .then((res) => setLogs(res.logs))
          .catch(() => undefined);
      }
    }, 10_000);
    return () => clearInterval(interval);
  }, [authRequired]);

  async function handleTokenSubmit(e: FormEvent) {
    e.preventDefault();
    setAccessToken(tokenInput);
    await loadAll();
  }

  async function refreshActivity(): Promise<void> {
    const [logsData, historyData] = await Promise.all([fetchLogsApi('all'), fetchHistoryApi()]);
    setLogs(logsData.logs);
    setSessions(historyData.sessions);
  }

  async function handleAddGame(input: {
    url: string;
    name?: string;
    enabled: boolean;
    strategyOverride: AutomationStrategy | null;
    autoStart: boolean;
  }): Promise<boolean> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await addGameApi(input);
      setStatus(updated);
      await refreshActivity();
      return true;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to add game.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateGame(
    id: string,
    patch: {
      url?: string;
      name?: string;
      enabled?: boolean;
      strategyOverride?: AutomationStrategy | null;
    }
  ): Promise<boolean> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await updateGameApi(id, patch);
      setStatus(updated);
      await refreshActivity();
      return true;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update game.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleGame(id: string, enabled: boolean): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await toggleGameApi(id, enabled);
      setStatus(updated);
      await refreshActivity();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to toggle game.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteGame(id: string): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await deleteGameApi(id);
      setStatus(updated);
      await refreshActivity();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to delete game.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePlayGame(id: string): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await playGameApi(id);
      setStatus(updated);
      await refreshActivity();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to start game.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleAutomation(enabled: boolean): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await setAutomationEnabledApi(enabled);
      setStatus(updated);
      const [logsData, historyData] = await Promise.all([fetchLogsApi('all'), fetchHistoryApi()]);
      setLogs(logsData.logs);
      setSessions(historyData.sessions);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update automation state.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveSettings(settings: AutomationSettings): Promise<boolean> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await updateSettingsApi(settings);
      setStatus(updated);
      const logsData = await fetchLogsApi('all');
      setLogs(logsData.logs);
      return true;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save settings.');
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handlePause(): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await pauseAutomationApi();
      setStatus(updated);
      const [logsData, historyData] = await Promise.all([fetchLogsApi('all'), fetchHistoryApi()]);
      setLogs(logsData.logs);
      setSessions(historyData.sessions);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to pause automation.');
    } finally {
      setBusy(false);
    }
  }

  async function handleResume(): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await resumeAutomationApi();
      setStatus(updated);
      const [logsData, historyData] = await Promise.all([fetchLogsApi('all'), fetchHistoryApi()]);
      setLogs(logsData.logs);
      setSessions(historyData.sessions);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to resume automation.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRestart(): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await restartAutomationApi();
      setStatus(updated);
      const [logsData, historyData] = await Promise.all([fetchLogsApi('all'), fetchHistoryApi()]);
      setLogs(logsData.logs);
      setSessions(historyData.sessions);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to restart session.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRunProbe(): Promise<void> {
    setBusy(true);
    setErrorMessage(null);
    try {
      const updated = await runProbeApi();
      setStatus({
        config: updated.config,
        runtime: updated.runtime,
        storage: updated.storage,
      });
      const [logsData, historyData] = await Promise.all([fetchLogsApi('all'), fetchHistoryApi()]);
      setLogs(logsData.logs);
      setSessions(historyData.sessions);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Probe failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRefreshLogs(): Promise<void> {
    setBusy(true);
    try {
      const [logsData, historyData] = await Promise.all([fetchLogsApi('all'), fetchHistoryApi()]);
      setLogs(logsData.logs);
      setSessions(historyData.sessions);
    } finally {
      setBusy(false);
    }
  }

  async function handleClearLogs(): Promise<void> {
    setBusy(true);
    try {
      await clearLogsApi();
      const logsData = await fetchLogsApi('all');
      setLogs(logsData.logs);
    } finally {
      setBusy(false);
    }
  }

  if (authRequired) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center px-4">
        <form
          onSubmit={handleTokenSubmit}
          className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-6 space-y-4"
        >
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Ramyam PlayLoop</h1>
            <p className="mt-1 text-sm text-slate-600">
              This instance requires the server access token configured in <span className="font-mono text-xs">PLAYLOOP_ACCESS_TOKEN</span>.
            </p>
          </div>
          <div>
            <label htmlFor="access-token" className="block text-sm font-medium text-slate-800">
              Access Token
            </label>
            <input
              id="access-token"
              type="password"
              required
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              className="mt-1.5 w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>
          <button
            type="submit"
            className="w-full py-2.5 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors"
          >
            Unlock Console
          </button>
        </form>
      </div>
    );
  }

  const activeNav = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-60 bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <a
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
              setMobileMenuOpen(false);
            }}
            className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Ramyam PlayLoop
          </a>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  setErrorMessage(null);
                  setMobileMenuOpen(false);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-5 py-4 border-t border-slate-200 text-xs text-slate-500 space-y-1">
          <div className="font-medium text-slate-700">Local File Persistence</div>
          <div className="font-mono truncate">{status?.storage.configPath ?? 'data/config.json'}</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 shrink-0 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0 truncate">
              <span className="text-slate-500">Console</span>
              <span className="text-slate-300" aria-hidden="true">/</span>
              <span className="font-semibold text-slate-900 truncate">{activeNav.label}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {status && status.runtime.enabledGames > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleToggleAutomation(!status.config.automationEnabled)}
                className={`px-4 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                  status.config.automationEnabled
                    ? 'bg-slate-900 text-white hover:bg-slate-800'
                    : 'bg-blue-700 text-white hover:bg-blue-800'
                }`}
              >
                {status.config.automationEnabled ? 'Stop Automation' : 'Start Automation'}
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1280px] w-full mx-auto">
          {loading ? (
            <div className="space-y-6">
              <div className="h-24 bg-white border border-slate-200 rounded-lg animate-pulse" />
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
                <div className="xl:col-span-7 h-80 bg-white border border-slate-200 rounded-lg animate-pulse" />
                <div className="xl:col-span-5 h-80 bg-white border border-slate-200 rounded-lg animate-pulse" />
              </div>
            </div>
          ) : !status ? (
            <div className="bg-white border border-red-200 rounded-lg p-6 text-sm text-red-800 space-y-3">
              <div className="font-semibold">Unable to connect to the local automation server.</div>
              <p>{errorMessage}</p>
              <button
                type="button"
                onClick={() => void loadAll()}
                className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
              >
                Retry Connection
              </button>
            </div>
          ) : activeTab === 'overview' ? (
            <OverviewView
              status={status}
              busy={busy}
              errorMessage={errorMessage}
              onAddGame={handleAddGame}
              onUpdateGame={handleUpdateGame}
              onToggleGame={handleToggleGame}
              onDeleteGame={handleDeleteGame}
              onPlayGame={handlePlayGame}
              onToggleAutomation={handleToggleAutomation}
              onPause={handlePause}
              onResume={handleResume}
              onRestart={handleRestart}
              onRunProbe={handleRunProbe}
              onNavigateDeployment={() => setActiveTab('deployment')}
            />
          ) : activeTab === 'games' ? (
            <GamesPanel
              status={status}
              busy={busy}
              errorMessage={errorMessage}
              onAddGame={handleAddGame}
              onUpdateGame={handleUpdateGame}
              onToggleGame={handleToggleGame}
              onDeleteGame={handleDeleteGame}
              onPlayGame={handlePlayGame}
            />
          ) : activeTab === 'automation' ? (
            <AutomationView
              settings={status.config.settings}
              busy={busy}
              onSaveSettings={handleSaveSettings}
            />
          ) : activeTab === 'logs' ? (
            <LogsView
              logs={logs}
              sessions={sessions}
              busy={busy}
              onRefresh={handleRefreshLogs}
              onClearLogs={handleClearLogs}
            />
          ) : (
            <DeploymentView status={status} files={deploymentFiles} />
          )}
        </main>
      </div>
    </div>
  );
}
