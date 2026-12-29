import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import type {
  AutomationSettings,
  AutomationStrategy,
  GameAdapterId,
  GameConfig,
  GameEntry,
  GameStatus,
  LogEntry,
  SessionRecord,
  StorageInfo,
} from '../shared/types.ts';
import { resolveAdapterForUrl } from './gameAdapters.ts';
import { deriveGameLabel, detectPlatform } from './urlSecurity.ts';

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

export function canonicalizeGameUrl(raw: string): string {
  try {
    const parsed = new URL(raw.trim());
    parsed.hash = '';
    const hostname = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : parsed.pathname;
    return `${parsed.protocol.toLowerCase()}//${hostname}${parsed.port ? `:${parsed.port}` : ''}${pathname}${parsed.search}`;
  } catch {
    return raw.trim().toLowerCase();
  }
}

function createDefaultConfig(): GameConfig {
  const now = new Date().toISOString();
  return {
    version: 3,
    games: [],
    activeGameId: null,
    lastPlayedGameId: null,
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
const MAX_SESSIONS = 150;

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

function isValidStrategy(val: unknown): val is AutomationStrategy {
  return (
    val === 'casual-arcade' ||
    val === 'action-wasd' ||
    val === 'pointer-sweep' ||
    val === 'idle-keepalive'
  );
}

function isValidAdapterId(val: unknown): val is GameAdapterId {
  return val === 'playgama' || val === 'html5-canvas' || val === 'generic-web';
}

function isValidGameStatus(val: unknown): val is GameStatus {
  return (
    val === 'idle' ||
    val === 'queued' ||
    val === 'playing' ||
    val === 'cooldown' ||
    val === 'paused' ||
    val === 'disabled' ||
    val === 'error' ||
    val === 'incompatible'
  );
}

function sanitizeSettings(raw: Partial<AutomationSettings> | undefined): AutomationSettings {
  const sched = raw?.schedule;
  return {
    strategy: isValidStrategy(raw?.strategy) ? raw.strategy : DEFAULT_SETTINGS.strategy,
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
    actionIntervalMs: clampNumber(
      raw?.actionIntervalMs,
      800,
      60000,
      DEFAULT_SETTINGS.actionIntervalMs
    ),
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

function sanitizeGameEntry(raw: unknown): GameEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : '';
  if (!rawUrl) return null;

  const now = new Date().toISOString();
  let host = '';
  try {
    host = new URL(rawUrl).hostname;
  } catch {
    return null;
  }
  const adapter = isValidAdapterId(obj.adapter) ? obj.adapter : resolveAdapterForUrl(rawUrl).id;
  const enabled = typeof obj.enabled === 'boolean' ? obj.enabled : true;

  return {
    id:
      typeof obj.id === 'string' && obj.id.trim().length > 0
        ? obj.id.trim().slice(0, 80)
        : crypto.randomUUID(),
    name:
      typeof obj.name === 'string' && obj.name.trim().length > 0
        ? obj.name.trim().slice(0, 120)
        : deriveGameLabel(rawUrl),
    url: rawUrl,
    platform:
      typeof obj.platform === 'string' && obj.platform.trim().length > 0
        ? obj.platform.trim().slice(0, 64)
        : detectPlatform(host),
    adapter,
    enabled,
    strategyOverride: isValidStrategy(obj.strategyOverride) ? obj.strategyOverride : null,
    status: !enabled
      ? 'disabled'
      : isValidGameStatus(obj.status) && obj.status !== 'playing'
        ? obj.status
        : 'idle',
    lastPlayedAt: typeof obj.lastPlayedAt === 'string' ? obj.lastPlayedAt : null,
    lastError: typeof obj.lastError === 'string' ? obj.lastError.slice(0, 300) : null,
    totalSessions: typeof obj.totalSessions === 'number' && obj.totalSessions >= 0 ? Math.floor(obj.totalSessions) : 0,
    completedSessions:
      typeof obj.completedSessions === 'number' && obj.completedSessions >= 0
        ? Math.floor(obj.completedSessions)
        : 0,
    totalPlayMs: typeof obj.totalPlayMs === 'number' && obj.totalPlayMs >= 0 ? Math.floor(obj.totalPlayMs) : 0,
    totalActionsSent:
      typeof obj.totalActionsSent === 'number' && obj.totalActionsSent >= 0
        ? Math.floor(obj.totalActionsSent)
        : 0,
    canvasChanges:
      typeof obj.canvasChanges === 'number' && obj.canvasChanges >= 0 ? Math.floor(obj.canvasChanges) : 0,
    gameplayVerified: Boolean(obj.gameplayVerified),
    startButtonClicked: Boolean(obj.startButtonClicked),
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
  };
}

function syncLegacyMirrors(config: GameConfig): GameConfig {
  const active =
    config.games.find((g) => g.id === config.activeGameId) ??
    config.games.find((g) => g.enabled) ??
    config.games[0] ??
    null;

  return {
    ...config,
    gameUrl: active ? active.url : null,
    gameLabel: active ? active.name : '',
    platform: active ? active.platform : '',
    urlSavedAt: active ? active.updatedAt : null,
  };
}

function mergeConfig(parsed: unknown): { config: GameConfig; migratedFromSingle: boolean } | null {
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  const now = new Date().toISOString();
  let migratedFromSingle = false;

  const games: GameEntry[] = [];
  const seenCanonical = new Set<string>();

  if (Array.isArray(obj.games)) {
    for (const item of obj.games) {
      const sanitized = sanitizeGameEntry(item);
      if (!sanitized) continue;
      const canon = canonicalizeGameUrl(sanitized.url);
      if (seenCanonical.has(canon)) continue;
      seenCanonical.add(canon);
      games.push(sanitized);
    }
  }

  // Zero-loss migration from v1 / v2 single-game config.json
  const legacyUrl =
    typeof obj.gameUrl === 'string' && obj.gameUrl.trim().length > 0 ? obj.gameUrl.trim() : null;
  if (games.length === 0 && legacyUrl) {
    migratedFromSingle = true;
    let host = '';
    try {
      host = new URL(legacyUrl).hostname;
    } catch {
      host = '';
    }
    const label =
      typeof obj.gameLabel === 'string' && obj.gameLabel.trim().length > 0
        ? obj.gameLabel.trim().slice(0, 120)
        : deriveGameLabel(legacyUrl);
    const platform =
      typeof obj.platform === 'string' && obj.platform.trim().length > 0
        ? obj.platform.trim().slice(0, 64)
        : detectPlatform(host);
    const savedAt = typeof obj.urlSavedAt === 'string' ? obj.urlSavedAt : now;

    games.push({
      id: crypto.randomUUID(),
      name: label,
      url: legacyUrl,
      platform,
      adapter: resolveAdapterForUrl(legacyUrl).id,
      enabled: true,
      strategyOverride: null,
      status: 'idle',
      lastPlayedAt: null,
      lastError: null,
      totalSessions: 0,
      completedSessions: 0,
      totalPlayMs: 0,
      totalActionsSent: 0,
      canvasChanges: 0,
      gameplayVerified: false,
      startButtonClicked: false,
      createdAt: savedAt,
      updatedAt: savedAt,
    });
  } else if (typeof obj.version === 'number' && obj.version < 3) {
    migratedFromSingle = true;
  }

  const hasEnabledGames = games.some((g) => g.enabled);
  const automationEnabled = Boolean(obj.automationEnabled) && hasEnabledGames;
  const activeGameId =
    typeof obj.activeGameId === 'string' && games.some((g) => g.id === obj.activeGameId)
      ? obj.activeGameId
      : games.find((g) => g.enabled)?.id ?? null;
  const lastPlayedGameId =
    typeof obj.lastPlayedGameId === 'string' && games.some((g) => g.id === obj.lastPlayedGameId)
      ? obj.lastPlayedGameId
      : null;

  const base: GameConfig = {
    version: 3,
    games,
    activeGameId,
    lastPlayedGameId,
    gameUrl: null,
    gameLabel: '',
    platform: '',
    automationEnabled,
    paused: Boolean(obj.paused) && automationEnabled,
    settings: sanitizeSettings(obj.settings as Partial<AutomationSettings> | undefined),
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : now,
    urlSavedAt: typeof obj.urlSavedAt === 'string' ? obj.urlSavedAt : null,
  };

  return { config: syncLegacyMirrors(base), migratedFromSingle };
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

  async init(): Promise<{
    restoredFromBackup: boolean;
    existedOnDisk: boolean;
    migratedFromSingle: boolean;
  }> {
    await fs.mkdir(this.dataDir, { recursive: true });

    let restoredFromBackup = false;
    let existedOnDisk = false;
    let migratedFromSingle = false;

    const primary = await this.tryReadConfig(this.configPath);
    if (primary) {
      this.config = primary.config;
      existedOnDisk = true;
      migratedFromSingle = primary.migratedFromSingle;
      if (migratedFromSingle) {
        await this.persistConfig();
      }
    } else {
      const backup = await this.tryReadConfig(this.backupPath);
      if (backup) {
        this.config = backup.config;
        restoredFromBackup = true;
        existedOnDisk = true;
        migratedFromSingle = backup.migratedFromSingle;
        await this.persistConfig();
      } else {
        this.config = createDefaultConfig();
        await this.persistConfig();
      }
    }

    await this.loadHistory();
    return { restoredFromBackup, existedOnDisk, migratedFromSingle };
  }

  private async tryReadConfig(
    filePath: string
  ): Promise<{ config: GameConfig; migratedFromSingle: boolean } | null> {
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
      games: this.config.games.map((g) => ({ ...g })),
      settings: {
        ...this.config.settings,
        schedule: { ...this.config.settings.schedule },
      },
    };
  }

  getGames(): GameEntry[] {
    return this.config.games.map((g) => ({ ...g }));
  }

  getGameById(id: string | null | undefined): GameEntry | null {
    if (!id) return null;
    const found = this.config.games.find((g) => g.id === id);
    return found ? { ...found } : null;
  }

  getEnabledGames(): GameEntry[] {
    return this.config.games.filter((g) => g.enabled).map((g) => ({ ...g }));
  }

  findGameByCanonicalUrl(url: string, excludeId?: string): GameEntry | null {
    const target = canonicalizeGameUrl(url);
    const found = this.config.games.find(
      (g) => g.id !== excludeId && canonicalizeGameUrl(g.url) === target
    );
    return found ? { ...found } : null;
  }

  selectNextEnabledGame(afterGameId?: string | null): GameEntry | null {
    const enabled = this.config.games.filter((g) => g.enabled);
    if (enabled.length === 0) return null;
    if (enabled.length === 1) return { ...enabled[0] };
    const pivot = afterGameId ?? this.config.lastPlayedGameId;
    if (!pivot) return { ...enabled[0] };
    const idx = enabled.findIndex((g) => g.id === pivot);
    const nextIdx = idx === -1 ? 0 : (idx + 1) % enabled.length;
    return { ...enabled[nextIdx] };
  }

  private async persistConfig(): Promise<void> {
    this.config = syncLegacyMirrors(this.config);
    const snapshot = this.getConfig();
    this.writeQueue = this.writeQueue.then(async () => {
      await atomicWriteJson(this.configPath, snapshot);
      await atomicWriteJson(this.backupPath, snapshot);
    });
    await this.writeQueue;
  }

  async addGame(input: {
    url: string;
    name?: string;
    platform?: string;
    enabled?: boolean;
    strategyOverride?: AutomationStrategy | null;
  }): Promise<GameEntry> {
    const duplicate = this.findGameByCanonicalUrl(input.url);
    if (duplicate) {
      throw new Error(`DUPLICATE_URL:${duplicate.name}`);
    }

    const now = new Date().toISOString();
    let host = '';
    try {
      host = new URL(input.url).hostname;
    } catch {
      host = '';
    }
    const enabled = input.enabled !== false;
    const entry: GameEntry = {
      id: crypto.randomUUID(),
      name:
        input.name && input.name.trim().length > 0
          ? input.name.trim().slice(0, 120)
          : deriveGameLabel(input.url),
      url: input.url.trim(),
      platform:
        input.platform && input.platform.trim().length > 0
          ? input.platform.trim().slice(0, 64)
          : detectPlatform(host),
      adapter: resolveAdapterForUrl(input.url).id,
      enabled,
      strategyOverride: isValidStrategy(input.strategyOverride) ? input.strategyOverride : null,
      status: enabled ? 'queued' : 'disabled',
      lastPlayedAt: null,
      lastError: null,
      totalSessions: 0,
      completedSessions: 0,
      totalPlayMs: 0,
      totalActionsSent: 0,
      canvasChanges: 0,
      gameplayVerified: false,
      startButtonClicked: false,
      createdAt: now,
      updatedAt: now,
    };

    this.config.games.push(entry);
    if (!this.config.activeGameId && enabled) {
      this.config.activeGameId = entry.id;
    }
    this.config.updatedAt = now;
    await this.persistConfig();
    return { ...entry };
  }

  async updateGame(
    id: string,
    patch: {
      url?: string;
      name?: string;
      platform?: string;
      enabled?: boolean;
      strategyOverride?: AutomationStrategy | null;
    }
  ): Promise<GameEntry | null> {
    const target = this.config.games.find((g) => g.id === id);
    if (!target) return null;

    if (patch.url !== undefined && patch.url.trim().length > 0) {
      const nextUrl = patch.url.trim();
      const dup = this.findGameByCanonicalUrl(nextUrl, id);
      if (dup) {
        throw new Error(`DUPLICATE_URL:${dup.name}`);
      }
      let host = '';
      try {
        host = new URL(nextUrl).hostname;
      } catch {
        host = '';
      }
      target.url = nextUrl;
      target.platform =
        patch.platform && patch.platform.trim().length > 0
          ? patch.platform.trim().slice(0, 64)
          : detectPlatform(host);
      target.adapter = resolveAdapterForUrl(nextUrl).id;
      target.lastError = null;
    }

    if (patch.name !== undefined && patch.name.trim().length > 0) {
      target.name = patch.name.trim().slice(0, 120);
    }

    if (patch.enabled !== undefined) {
      target.enabled = Boolean(patch.enabled);
      target.status = target.enabled ? (target.status === 'disabled' ? 'queued' : target.status) : 'disabled';
    }

    if (patch.strategyOverride !== undefined) {
      target.strategyOverride = isValidStrategy(patch.strategyOverride)
        ? patch.strategyOverride
        : null;
    }

    const now = new Date().toISOString();
    target.updatedAt = now;
    this.config.updatedAt = now;

    if (!this.config.games.some((g) => g.enabled)) {
      this.config.automationEnabled = false;
      this.config.paused = false;
    }

    await this.persistConfig();
    return { ...target };
  }

  async deleteGame(id: string): Promise<GameEntry | null> {
    const idx = this.config.games.findIndex((g) => g.id === id);
    if (idx === -1) return null;
    const [removed] = this.config.games.splice(idx, 1);

    if (this.config.activeGameId === id) {
      this.config.activeGameId = this.config.games.find((g) => g.enabled)?.id ?? null;
    }
    if (this.config.lastPlayedGameId === id) {
      this.config.lastPlayedGameId = null;
    }
    if (!this.config.games.some((g) => g.enabled)) {
      this.config.automationEnabled = false;
      this.config.paused = false;
    }

    this.config.updatedAt = new Date().toISOString();
    await this.persistConfig();
    return removed;
  }

  updateGameRuntimeStats(
    id: string,
    patch: Partial<
      Pick<
        GameEntry,
        | 'status'
        | 'lastPlayedAt'
        | 'lastError'
        | 'totalSessions'
        | 'completedSessions'
        | 'totalPlayMs'
        | 'totalActionsSent'
        | 'canvasChanges'
        | 'gameplayVerified'
        | 'startButtonClicked'
      >
    >,
    flushImmediately = false
  ): void {
    const target = this.config.games.find((g) => g.id === id);
    if (!target) return;
    Object.assign(target, patch);
    target.updatedAt = new Date().toISOString();
    this.config.updatedAt = target.updatedAt;
    if (flushImmediately) {
      void this.persistConfig();
    }
  }

  async flushConfigNow(): Promise<void> {
    await this.persistConfig();
  }

  async setActiveAndLastPlayed(activeId: string | null, markLastPlayed?: string): Promise<void> {
    this.config.activeGameId = activeId;
    if (markLastPlayed) {
      this.config.lastPlayedGameId = markLastPlayed;
    }
    this.config.updatedAt = new Date().toISOString();
    await this.persistConfig();
  }

  /** Backward-compatible single-URL save wrapper (updates primary game or adds new entry). */
  async saveGameUrl(url: string, label: string, platform: string): Promise<GameConfig> {
    const existing = this.findGameByCanonicalUrl(url);
    if (existing) {
      await this.updateGame(existing.id, { url, name: label, platform, enabled: true });
      this.config.activeGameId = existing.id;
    } else if (this.config.games.length === 0) {
      const added = await this.addGame({ url, name: label, platform, enabled: true });
      this.config.activeGameId = added.id;
    } else {
      const added = await this.addGame({ url, name: label, platform, enabled: true });
      this.config.activeGameId = added.id;
    }
    await this.persistConfig();
    return this.getConfig();
  }

  /** Backward-compatible remove wrapper (removes active/first game only). */
  async removeGameUrl(): Promise<GameConfig> {
    const targetId = this.config.activeGameId ?? this.config.games[0]?.id;
    if (targetId) {
      await this.deleteGame(targetId);
    }
    return this.getConfig();
  }

  async setAutomationEnabled(enabled: boolean): Promise<GameConfig> {
    const now = new Date().toISOString();
    const hasEnabled = this.config.games.some((g) => g.enabled);
    this.config = {
      ...this.config,
      automationEnabled: enabled && hasEnabled,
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
      paused: paused && this.config.automationEnabled && this.config.games.some((g) => g.enabled),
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
    const now = new Date().toISOString();
    for (const existing of this.history.sessions) {
      if (existing.status === 'active') {
        existing.status = 'completed';
        existing.endedAt = now;
        existing.durationMs = Math.max(
          0,
          Date.now() - new Date(existing.startedAt).getTime()
        );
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

  getAggregateGameStats(): {
    totalGames: number;
    enabledGames: number;
    totalCompletedSessions: number;
    totalGameplayHours: number;
  } {
    const totalGames = this.config.games.length;
    const enabledGames = this.config.games.filter((g) => g.enabled).length;
    const totalCompletedSessions = this.config.games.reduce(
      (sum, g) => sum + g.completedSessions,
      0
    );
    const totalPlayMs = this.config.games.reduce((sum, g) => sum + g.totalPlayMs, 0);
    return {
      totalGames,
      enabledGames,
      totalCompletedSessions,
      totalGameplayHours: Math.round((totalPlayMs / 3_600_000) * 100) / 100,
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
