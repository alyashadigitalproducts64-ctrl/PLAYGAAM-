import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type {
  AutomationSettings,
  GameConfig,
  LogEntry,
  SessionRecord,
  StorageInfo,
} from '../shared/types.ts';

export const DEFAULT_SETTINGS: AutomationSettings = {
  strategy: 'casual-arcade',
  cycleEnabled: true,
  playDurationMinutes: 30,
  idleDurationMinutes: 30,
  actionIntervalMs: 3500,
  probeIntervalSeconds: 30,
  sessionRotationMinutes: 30,
  screenshotIntervalSeconds: 15,
  viewportWidth: 1280,
  viewportHeight: 720,
  muteAudio: true,
  autoClickStart: true,
  autoRestartOnError: true,
  maxRetriesBeforeBackoff: 3,
  schedule: {
    enabled: false,
    startHour: 0,
    endHour: 24,
    timezoneLabel: 'Server Local',
  },
};

function createDefaultConfig(): GameConfig {
  const now = new Date().toISOString();
  return {
    version: 2,
    gameUrl: null,
    gameLabel: '',
    platform: '',
    automationEnabled: false,
    paused: false,
    settings: {
      ...DEFAULT_SETTINGS,
      schedule: { ...DEFAULT_SETTINGS.schedule },
    },
    createdAt: now,
    updatedAt: now,
    urlSavedAt: null,
  };
}

interface PersistedHistory {
  logs: LogEntry[];
  sessions: SessionRecord[];
  totalActionsSent: number;
  totalChecksCompleted: number;
  totalRestarts: number;
  totalCyclesCompleted: number;
}

const MAX_LOGS = 300;
const MAX_SESSIONS = 100;

function ensureWithinDir(baseDir: string, fileName: string): string {
  const resolved = path.resolve(baseDir, fileName);
  const baseWithSep = baseDir.endsWith(path.sep) ? baseDir : baseDir + path.sep;
  if (!resolved.startsWith(baseWithSep)) {
    throw new Error('Resolved path escapes configured DATA_DIR boundary.');
  }
  return resolved;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

function sanitizeSettings(raw: Partial<AutomationSettings> | undefined): AutomationSettings {
  const sched = raw?.schedule;
  return {
    strategy:
      raw?.strategy === 'casual-arcade' ||
      raw?.strategy === 'action-wasd' ||
      raw?.strategy === 'pointer-sweep' ||
      raw?.strategy === 'idle-keepalive'
        ? raw.strategy
        : DEFAULT_SETTINGS.strategy,
    cycleEnabled:
      typeof raw?.cycleEnabled === 'boolean' ? raw.cycleEnabled : DEFAULT_SETTINGS.cycleEnabled,
    playDurationMinutes: clampNumber(
      raw?.playDurationMinutes,
      1,
      240,
      DEFAULT_SETTINGS.playDurationMinutes
    ),
    idleDurationMinutes: clampNumber(
      raw?.idleDurationMinutes,
      1,
      240,
      DEFAULT_SETTINGS.idleDurationMinutes
    ),
    actionIntervalMs: clampNumber(raw?.actionIntervalMs, 800, 60000, DEFAULT_SETTINGS.actionIntervalMs),
    probeIntervalSeconds: clampNumber(
      raw?.probeIntervalSeconds,
      10,
      3600,
      DEFAULT_SETTINGS.probeIntervalSeconds
    ),
    sessionRotationMinutes: clampNumber(
      raw?.sessionRotationMinutes,
      5,
      1440,
      DEFAULT_SETTINGS.sessionRotationMinutes
    ),
    screenshotIntervalSeconds: clampNumber(
      raw?.screenshotIntervalSeconds,
      5,
      300,
      DEFAULT_SETTINGS.screenshotIntervalSeconds
    ),
    viewportWidth: clampNumber(raw?.viewportWidth, 640, 1920, DEFAULT_SETTINGS.viewportWidth),
    viewportHeight: clampNumber(raw?.viewportHeight, 480, 1080, DEFAULT_SETTINGS.viewportHeight),
    muteAudio: typeof raw?.muteAudio === 'boolean' ? raw.muteAudio : DEFAULT_SETTINGS.muteAudio,
    autoClickStart:
      typeof raw?.autoClickStart === 'boolean' ? raw.autoClickStart : DEFAULT_SETTINGS.autoClickStart,
    autoRestartOnError:
      typeof raw?.autoRestartOnError === 'boolean'
        ? raw.autoRestartOnError
        : DEFAULT_SETTINGS.autoRestartOnError,
    maxRetriesBeforeBackoff: clampNumber(
      raw?.maxRetriesBeforeBackoff,
      1,
      10,
      DEFAULT_SETTINGS.maxRetriesBeforeBackoff
    ),
    schedule: {
      enabled: typeof sched?.enabled === 'boolean' ? sched.enabled : false,
      startHour: clampNumber(sched?.startHour, 0, 23, 0),
      endHour: clampNumber(sched?.endHour, 1, 24, 24),
      timezoneLabel:
        typeof sched?.timezoneLabel === 'string' && sched.timezoneLabel.trim()
          ? sched.timezoneLabel.trim().slice(0, 64)
          : 'Server Local',
    },
  };
}

function mergeConfig(parsed: unknown): GameConfig | null {
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const now = new Date().toISOString();
  const gameUrl =
    typeof obj.gameUrl === 'string' && obj.gameUrl.trim().length > 0 ? obj.gameUrl.trim() : null;
  const automationEnabled = Boolean(obj.automationEnabled) && gameUrl !== null;
  return {
    version: 2,
    gameUrl,
    gameLabel: typeof obj.gameLabel === 'string' ? obj.gameLabel.slice(0, 120) : '',
    platform: typeof obj.platform === 'string' ? obj.platform.slice(0, 64) : '',
    automationEnabled,
    paused: Boolean(obj.paused) && automationEnabled,
    settings: sanitizeSettings(obj.settings as Partial<AutomationSettings> | undefined),
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
    urlSavedAt: typeof obj.urlSavedAt === 'string' ? obj.urlSavedAt : null,
  };
}

async function atomicWriteJson(targetPath: string, data: unknown): Promise<void> {
  const dir = path.dirname(targetPath);
  await fs.mkdir(dir, { recursive: true });
  const tempPath = `${targetPath}.tmp.${process.pid}.${Date.now()}.${crypto.randomBytes(4).toString('hex')}`;
  const serialized = JSON.stringify(data, null, 2) + '\n';
  const handle = await fs.open(tempPath, 'w', 0o600);
  try {
    await handle.writeFile(serialized, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await fs.rename(tempPath, targetPath);
}

export class ConfigStore {
  readonly dataDir: string;
  readonly configPath: string;
  readonly backupPath: string;
  readonly historyPath: string;

  private config: GameConfig;
  private history: PersistedHistory;
  private historyFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(customDataDir?: string) {
    const rawDir = customDataDir || process.env.DATA_DIR || path.resolve(process.cwd(), 'data');
    this.dataDir = path.resolve(rawDir);
    this.configPath = ensureWithinDir(this.dataDir, 'config.json');
    this.backupPath = ensureWithinDir(this.dataDir, 'config.backup.json');
    this.historyPath = ensureWithinDir(this.dataDir, 'history.json');

    this.config = createDefaultConfig();
    this.history = {
      logs: [],
      sessions: [],
      totalActionsSent: 0,
      totalChecksCompleted: 0,
      totalRestarts: 0,
      totalCyclesCompleted: 0,
    };
  }

  async init(): Promise<{ restoredFromBackup: boolean; existedOnDisk: boolean }> {
    await fs.mkdir(this.dataDir, { recursive: true });

    let restoredFromBackup = false;
    let existedOnDisk = false;

    const primary = await this.tryReadConfig(this.configPath);
    if (primary) {
      this.config = primary;
      existedOnDisk = true;
    } else {
      const backup = await this.tryReadConfig(this.backupPath);
      if (backup) {
        this.config = backup;
        restoredFromBackup = true;
        existedOnDisk = true;
        await atomicWriteJson(this.configPath, this.config);
      } else {
        this.config = createDefaultConfig();
        await atomicWriteJson(this.configPath, this.config);
        await atomicWriteJson(this.backupPath, this.config);
      }
    }

    await this.loadHistory();
    return { restoredFromBackup, existedOnDisk };
  }

  private async tryReadConfig(filePath: string): Promise<GameConfig | null> {
    try {
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw);
      return mergeConfig(parsed);
    } catch {
      return null;
    }
  }

  private async loadHistory(): Promise<void> {
    try {
      const raw = await fs.readFile(this.historyPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedHistory>;
      this.history = {
        logs: Array.isArray(parsed.logs) ? parsed.logs.slice(-MAX_LOGS) : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions.slice(0, MAX_SESSIONS) : [],
        totalActionsSent: typeof parsed.totalActionsSent === 'number' ? parsed.totalActionsSent : 0,
        totalChecksCompleted:
          typeof parsed.totalChecksCompleted === 'number' ? parsed.totalChecksCompleted : 0,
        totalRestarts: typeof parsed.totalRestarts === 'number' ? parsed.totalRestarts : 0,
        totalCyclesCompleted:
          typeof parsed.totalCyclesCompleted === 'number' ? parsed.totalCyclesCompleted : 0,
      };
    } catch {
      this.history = {
        logs: [],
        sessions: [],
        totalActionsSent: 0,
        totalChecksCompleted: 0,
        totalRestarts: 0,
        totalCyclesCompleted: 0,
      };
    }
  }

  getConfig(): GameConfig {
    return {
      ...this.config,
      settings: {
        ...this.config.settings,
        schedule: { ...this.config.settings.schedule },
      },
    };
  }

  private async persistConfig(): Promise<void> {
    const snapshot = this.getConfig();
    this.writeQueue = this.writeQueue.then(async () => {
      await atomicWriteJson(this.configPath, snapshot);
      await atomicWriteJson(this.backupPath, snapshot);
    });
    await this.writeQueue;
  }

  async saveGameUrl(url: string, label: string, platform: string): Promise<GameConfig> {
    const now = new Date().toISOString();
    this.config = {
      ...this.config,
      gameUrl: url,
      gameLabel: label.slice(0, 120),
      platform: platform.slice(0, 64),
      paused: false,
      urlSavedAt: now,
      updatedAt: now,
    };
    await this.persistConfig();
    return this.getConfig();
  }

  async removeGameUrl(): Promise<GameConfig> {
    const now = new Date().toISOString();
    this.config = {
      ...this.config,
      gameUrl: null,
      gameLabel: '',
      platform: '',
      automationEnabled: false,
      paused: false,
      urlSavedAt: null,
      updatedAt: now,
    };
    await this.persistConfig();
    return this.getConfig();
  }

  async setAutomationEnabled(enabled: boolean): Promise<GameConfig> {
    const now = new Date().toISOString();
    this.config = {
      ...this.config,
      automationEnabled: enabled && this.config.gameUrl !== null,
      paused: false,
      updatedAt: now,
    };
    await this.persistConfig();
    return this.getConfig();
  }

  async setPaused(paused: boolean): Promise<GameConfig> {
    const now = new Date().toISOString();
    this.config = {
      ...this.config,
      paused: paused && this.config.automationEnabled && this.config.gameUrl !== null,
      updatedAt: now,
    };
    await this.persistConfig();
    return this.getConfig();
  }

  async updateSettings(partial: Partial<AutomationSettings>): Promise<GameConfig> {
    const now = new Date().toISOString();
    const merged: Partial<AutomationSettings> = {
      ...this.config.settings,
      ...partial,
      schedule: {
        ...this.config.settings.schedule,
        ...(partial.schedule ?? {}),
      },
    };
    this.config = {
      ...this.config,
      settings: sanitizeSettings(merged),
      updatedAt: now,
    };
    await this.persistConfig();
    return this.getConfig();
  }

  getLogs(): LogEntry[] {
    return [...this.history.logs];
  }

  appendLog(entry: Omit<LogEntry, 'id' | 'timestamp'> & { timestamp?: string }): LogEntry {
    const full: LogEntry = {
      id: crypto.randomUUID(),
      timestamp: entry.timestamp ?? new Date().toISOString(),
      level: entry.level,
      source: entry.source,
      message: entry.message.slice(0, 500),
    };
    this.history.logs.push(full);
    if (this.history.logs.length > MAX_LOGS) {
      this.history.logs = this.history.logs.slice(-MAX_LOGS);
    }
    this.scheduleHistoryFlush();
    return full;
  }

  clearLogs(): void {
    this.history.logs = [];
    this.scheduleHistoryFlush(true);
  }

  getSessions(): SessionRecord[] {
    return [...this.history.sessions];
  }

  recordSessionStart(session: SessionRecord): void {
    // Guarantee no duplicate active sessions exist in history
    const now = new Date().toISOString();
    for (const existing of this.history.sessions) {
      if (existing.status === 'active') {
        existing.status = 'completed';
        existing.endedAt = now;
        existing.note = existing.note || 'Closed before starting next session';
      }
    }
    this.history.sessions.unshift(session);
    if (this.history.sessions.length > MAX_SESSIONS) {
      this.history.sessions = this.history.sessions.slice(0, MAX_SESSIONS);
    }
    this.scheduleHistoryFlush(true);
  }

  updateSession(id: string, patch: Partial<SessionRecord>): void {
    const target = this.history.sessions.find((s) => s.id === id);
    if (!target) return;
    Object.assign(target, patch);
    this.scheduleHistoryFlush();
  }

  getCounters(): {
    totalActionsSent: number;
    totalChecksCompleted: number;
    totalRestarts: number;
    totalCyclesCompleted: number;
  } {
    return {
      totalActionsSent: this.history.totalActionsSent,
      totalChecksCompleted: this.history.totalChecksCompleted,
      totalRestarts: this.history.totalRestarts,
      totalCyclesCompleted: this.history.totalCyclesCompleted,
    };
  }

  incrementActions(count = 1): number {
    this.history.totalActionsSent += count;
    this.scheduleHistoryFlush();
    return this.history.totalActionsSent;
  }

  incrementChecks(count = 1): number {
    this.history.totalChecksCompleted += count;
    this.scheduleHistoryFlush();
    return this.history.totalChecksCompleted;
  }

  incrementRestarts(count = 1): number {
    this.history.totalRestarts += count;
    this.scheduleHistoryFlush(true);
    return this.history.totalRestarts;
  }

  incrementCyclesCompleted(count = 1): number {
    this.history.totalCyclesCompleted += count;
    this.scheduleHistoryFlush(true);
    return this.history.totalCyclesCompleted;
  }

  private scheduleHistoryFlush(immediate = false): void {
    if (this.historyFlushTimer && !immediate) return;
    if (this.historyFlushTimer) {
      clearTimeout(this.historyFlushTimer);
      this.historyFlushTimer = null;
    }
    const delay = immediate ? 50 : 1200;
    this.historyFlushTimer = setTimeout(() => {
      this.historyFlushTimer = null;
      void this.flushHistoryNow();
    }, delay);
  }

  async flushHistoryNow(): Promise<void> {
    if (this.historyFlushTimer) {
      clearTimeout(this.historyFlushTimer);
      this.historyFlushTimer = null;
    }
    const snapshot = this.history;
    await atomicWriteJson(this.historyPath, snapshot).catch(() => {
      // Avoid crashing runtime loop on transient disk errors
    });
  }

  getStorageInfo(authProtected: boolean): StorageInfo {
    let configFileSizeBytes = 0;
    let backupExists = false;
    try {
      const stat = fsSync.statSync(this.configPath);
      configFileSizeBytes = stat.size;
    } catch {
      configFileSizeBytes = 0;
    }
    try {
      backupExists = fsSync.existsSync(this.backupPath);
    } catch {
      backupExists = false;
    }
    return {
      dataDir: this.dataDir,
      configPath: this.configPath,
      backupPath: this.backupPath,
      historyPath: this.historyPath,
      backupExists,
      configFileSizeBytes,
      lastSavedAt: this.config.updatedAt,
      authProtected,
    };
  }
}
