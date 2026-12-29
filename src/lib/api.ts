import type {
  AutomationSettings,
  AutomationStrategy,
  DeploymentFileInfo,
  GameEntry,
  GameStatus,
  LogEntry,
  LogLevel,
  ProbeSnapshot,
  RuntimeState,
  SessionRecord,
  StatusPayload,
} from '../../shared/types.ts';

let inMemoryToken = '';

export function setAccessToken(token: string): void {
  inMemoryToken = token.trim();
}

export function getAccessToken(): string {
  return inMemoryToken;
}

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryToken) {
    headers.set('Authorization', `Bearer ${inMemoryToken}`);
  }

  const response = await fetch(path, {
    ...init,
    headers,
  });

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const data = (await response.json()) as { error?: string };
      if (data?.error) message = data.error;
    } catch {
      // Keep generic message
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as T;
}

export function fetchStatus(): Promise<StatusPayload> {
  return apiRequest<StatusPayload>('/api/status');
}

export function addGameApi(input: {
  url: string;
  name?: string;
  enabled?: boolean;
  strategyOverride?: AutomationStrategy | null;
  autoStart?: boolean;
}): Promise<StatusPayload & { game: GameEntry }> {
  return apiRequest<StatusPayload & { game: GameEntry }>('/api/games', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateGameApi(
  id: string,
  patch: {
    url?: string;
    name?: string;
    enabled?: boolean;
    strategyOverride?: AutomationStrategy | null;
  }
): Promise<StatusPayload & { game: GameEntry }> {
  return apiRequest<StatusPayload & { game: GameEntry }>(`/api/games/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

export function toggleGameApi(
  id: string,
  enabled: boolean
): Promise<StatusPayload & { game: GameEntry }> {
  return apiRequest<StatusPayload & { game: GameEntry }>(
    `/api/games/${encodeURIComponent(id)}/toggle`,
    {
      method: 'PATCH',
      body: JSON.stringify({ enabled }),
    }
  );
}

export function deleteGameApi(id: string): Promise<StatusPayload & { removed: GameEntry }> {
  return apiRequest<StatusPayload & { removed: GameEntry }>(
    `/api/games/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
    }
  );
}

export function playGameApi(id: string): Promise<StatusPayload> {
  return apiRequest<StatusPayload>(`/api/games/${encodeURIComponent(id)}/play`, {
    method: 'POST',
  });
}

export function saveGameUrlApi(
  url: string,
  label?: string,
  autoEnable?: boolean
): Promise<StatusPayload> {
  return apiRequest<StatusPayload>('/api/config/url', {
    method: 'PUT',
    body: JSON.stringify({ url, label, autoEnable }),
  });
}

export function removeGameUrlApi(): Promise<StatusPayload> {
  return apiRequest<StatusPayload>('/api/config/url', {
    method: 'DELETE',
  });
}

export function setAutomationEnabledApi(enabled: boolean): Promise<StatusPayload> {
  return apiRequest<StatusPayload>('/api/config/automation', {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  });
}

export function pauseAutomationApi(): Promise<StatusPayload> {
  return apiRequest<StatusPayload>('/api/automation/pause', {
    method: 'POST',
  });
}

export function resumeAutomationApi(): Promise<StatusPayload> {
  return apiRequest<StatusPayload>('/api/automation/resume', {
    method: 'POST',
  });
}

export function restartAutomationApi(): Promise<StatusPayload> {
  return apiRequest<StatusPayload>('/api/automation/restart', {
    method: 'POST',
  });
}

export function runProbeApi(): Promise<StatusPayload & { probe: ProbeSnapshot | null }> {
  return apiRequest<StatusPayload & { probe: ProbeSnapshot | null }>('/api/automation/probe', {
    method: 'POST',
  });
}

export function updateSettingsApi(
  settings: Partial<AutomationSettings>
): Promise<StatusPayload> {
  return apiRequest<StatusPayload>('/api/config/settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

export function fetchLogsApi(level: LogLevel | 'all' = 'all'): Promise<{ logs: LogEntry[] }> {
  const qs = level !== 'all' ? `?level=${encodeURIComponent(level)}` : '';
  return apiRequest<{ logs: LogEntry[] }>(`/api/logs${qs}`);
}

export function clearLogsApi(): Promise<{ ok: boolean }> {
  return apiRequest<{ ok: boolean }>('/api/logs', {
    method: 'DELETE',
  });
}

export function fetchHistoryApi(): Promise<{ sessions: SessionRecord[] }> {
  return apiRequest<{ sessions: SessionRecord[] }>('/api/history');
}

export function fetchDeploymentFilesApi(): Promise<{ files: DeploymentFileInfo[] }> {
  return apiRequest<{ files: DeploymentFileInfo[] }>('/api/deployment');
}

export function isSafeHttpHref(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function formatRuntimeState(state: RuntimeState): {
  label: string;
  toneClass: string;
} {
  switch (state) {
    case 'running':
      return { label: 'Playing', toneClass: 'text-emerald-700' };
    case 'idle-cycle':
      return { label: 'Idle Cooldown', toneClass: 'text-blue-700' };
    case 'paused':
      return { label: 'Paused', toneClass: 'text-amber-700' };
    case 'probing':
      return { label: 'Monitoring', toneClass: 'text-emerald-700' };
    case 'starting':
      return { label: 'Starting', toneClass: 'text-blue-700' };
    case 'reconnecting':
      return { label: 'Reconnecting', toneClass: 'text-amber-700' };
    case 'scheduled-pause':
      return { label: 'Scheduled pause', toneClass: 'text-amber-700' };
    case 'error':
      return { label: 'Error', toneClass: 'text-red-700' };
    case 'stopped':
      return { label: 'Stopped', toneClass: 'text-slate-600' };
    case 'idle':
    default:
      return { label: 'Awaiting Game', toneClass: 'text-slate-500' };
  }
}

export function formatGameStatus(status: GameStatus): {
  label: string;
  toneClass: string;
} {
  switch (status) {
    case 'playing':
      return { label: 'Playing', toneClass: 'text-emerald-700 font-medium' };
    case 'cooldown':
      return { label: 'Cooldown', toneClass: 'text-blue-700 font-medium' };
    case 'queued':
      return { label: 'Queued', toneClass: 'text-slate-700' };
    case 'paused':
      return { label: 'Paused', toneClass: 'text-amber-700 font-medium' };
    case 'incompatible':
      return { label: 'Incompatible', toneClass: 'text-red-700 font-medium' };
    case 'error':
      return { label: 'Error', toneClass: 'text-red-700 font-medium' };
    case 'disabled':
      return { label: 'Disabled', toneClass: 'text-slate-400' };
    case 'idle':
    default:
      return { label: 'Idle', toneClass: 'text-slate-600' };
  }
}

export function formatCountdownUntil(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return '—';
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return '—';
  const diffSec = Math.max(0, Math.ceil((target - nowMs) / 1000));
  const hours = Math.floor(diffSec / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(seconds).padStart(2, '0')}s`;
  }
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}

export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatDurationSince(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return '—';
  const start = new Date(iso).getTime();
  if (Number.isNaN(start)) return '—';
  const diffSec = Math.max(0, Math.floor((nowMs - start) / 1000));
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const minutes = Math.floor((diffSec % 3600) / 60);
  const seconds = diffSec % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function formatPlayDuration(ms: number): string {
  if (!ms || ms < 1000) return '0m';
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return `${Math.max(1, Math.round(ms / 1000))}s`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}
