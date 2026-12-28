export type AutomationStrategy =
  | 'casual-arcade'
  | 'action-wasd'
  | 'pointer-sweep'
  | 'idle-keepalive';

export type LogLevel = 'info' | 'warn' | 'error';

export type EngineMode = 'playwright' | 'monitor-only';

export type CyclePhase = 'none' | 'playing' | 'idle' | 'paused';

export type RuntimeState =
  | 'idle'
  | 'idle-cycle'
  | 'paused'
  | 'scheduled-pause'
  | 'starting'
  | 'running'
  | 'probing'
  | 'reconnecting'
  | 'stopped'
  | 'error';

export interface ActiveSchedule {
  enabled: boolean;
  startHour: number; // 0-23
  endHour: number; // 1-24
  timezoneLabel: string;
}

export interface AutomationSettings {
  strategy: AutomationStrategy;
  cycleEnabled: boolean;
  playDurationMinutes: number;
  idleDurationMinutes: number;
  actionIntervalMs: number;
  probeIntervalSeconds: number;
  sessionRotationMinutes: number;
  screenshotIntervalSeconds: number;
  viewportWidth: number;
  viewportHeight: number;
  muteAudio: boolean;
  autoClickStart: boolean;
  autoRestartOnError: boolean;
  maxRetriesBeforeBackoff: number;
  schedule: ActiveSchedule;
}

export interface GameConfig {
  version: number;
  gameUrl: string | null;
  gameLabel: string;
  platform: string;
  automationEnabled: boolean;
  paused: boolean;
  settings: AutomationSettings;
  createdAt: string;
  updatedAt: string;
  urlSavedAt: string | null;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  source: 'system' | 'scheduler' | 'browser' | 'config' | 'probe';
  message: string;
}

export interface SessionRecord {
  id: string;
  gameUrl: string;
  platform: string;
  mode: EngineMode;
  cycleNumber: number;
  startedAt: string;
  endedAt: string | null;
  status: 'active' | 'completed' | 'failed' | 'stopped';
  actionsSent: number;
  checksCompleted: number;
  canvasChanges: number;
  startButtonClicked: boolean;
  lastHttpStatus: number | null;
  lastLatencyMs: number | null;
  note: string;
}

export interface ProbeSnapshot {
  checkedAt: string;
  reachable: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  contentType: string | null;
  finalUrl: string | null;
  detectedTitle: string | null;
  hasCanvasOrIframe: boolean;
  error: string | null;
}

export interface BrowserDiagnostics {
  available: boolean;
  executablePath: string | null;
  source: 'env' | 'system' | 'playwright' | 'none';
  installHint: string;
}

export interface RuntimeStatus {
  state: RuntimeState;
  engineMode: EngineMode;
  browser: BrowserDiagnostics;
  serverStartedAt: string;
  sessionStartedAt: string | null;
  currentSessionId: string | null;
  cyclePhase: CyclePhase;
  cycleNumber: number;
  phaseStartedAt: string | null;
  phaseEndsAt: string | null;
  playDurationMs: number;
  idleDurationMs: number;
  acceleratedTestMode: boolean;
  totalActionsSent: number;
  sessionActionsSent: number;
  totalChecksCompleted: number;
  totalRestarts: number;
  consecutiveErrors: number;
  maxConsecutiveRetries: number;
  lastError: string | null;
  lastActionAt: string | null;
  lastActionLabel: string | null;
  nextCycleAt: string | null;
  canvasDetected: boolean;
  startButtonClicked: boolean;
  canvasChangedCount: number;
  gameplayVerified: boolean;
  frameCount: number;
  hasScreenshot: boolean;
  lastScreenshotAt: string | null;
  browserConnected: boolean;
  browserPid: number | null;
  memoryRssMb: number;
  heapUsedMb: number;
  cpuUserMs: number;
  lastProbe: ProbeSnapshot | null;
}

export interface StorageInfo {
  dataDir: string;
  configPath: string;
  backupPath: string;
  historyPath: string;
  backupExists: boolean;
  configFileSizeBytes: number;
  lastSavedAt: string;
  authProtected: boolean;
}

export interface StatusPayload {
  config: GameConfig;
  runtime: RuntimeStatus;
  storage: StorageInfo;
}

export interface DeploymentFileInfo {
  id: string;
  filename: string;
  title: string;
  description: string;
  content: string;
}
