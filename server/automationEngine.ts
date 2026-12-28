import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Frame, type Page } from 'playwright-core';
import type {
  AutomationStrategy,
  BrowserDiagnostics,
  CyclePhase,
  GameConfig,
  LogEntry,
  LogLevel,
  ProbeSnapshot,
  RuntimeState,
  RuntimeStatus,
  SessionRecord,
} from '../shared/types.ts';
import type { ConfigStore } from './configStore.ts';
import { isSafeOutboundUrl } from './urlSecurity.ts';

const SYSTEM_CHROME_CANDIDATES = [
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/snap/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
];

const START_BUTTON_PATTERNS = [
  /^play$/i,
  /^play now$/i,
  /^start$/i,
  /^start game$/i,
  /^continue$/i,
  /^resume$/i,
  /^tap to play$/i,
  /^click to play$/i,
  /^try again$/i,
  /^restart$/i,
  /^new game$/i,
];

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function scanPlaywrightDir(rootDir: string): string | null {
  try {
    if (!fs.existsSync(rootDir)) return null;
    const entries = fs.readdirSync(rootDir, { withFileTypes: true });
    // Prefer full chromium over headless shell
    const sorted = [...entries].sort((a, b) => {
      const aShell = a.name.includes('headless_shell') ? 1 : 0;
      const bShell = b.name.includes('headless_shell') ? 1 : 0;
      if (aShell !== bShell) return aShell - bShell;
      return b.name.localeCompare(a.name);
    });

    const relativeCandidates = [
      ['chrome-linux', 'chrome'],
      ['chrome-linux64', 'chrome'],
      ['chrome-headless-shell-linux64', 'chrome-headless-shell'],
      ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'],
      ['chrome-win', 'chrome.exe'],
    ];

    for (const entry of sorted) {
      if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (!entry.name.includes('chrom')) continue;
      const entryPath = path.join(rootDir, entry.name);
      // Check direct chrome-headless-shell symlink target
      const directShell = path.join(entryPath, 'chrome-headless-shell');
      if (isExecutableFile(directShell)) return directShell;

      for (const rel of relativeCandidates) {
        const candidate = path.join(entryPath, ...rel);
        if (isExecutableFile(candidate)) return candidate;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function detectChromium(): BrowserDiagnostics {
  const envPath = process.env.CHROME_PATH?.trim();
  if (envPath && isExecutableFile(envPath)) {
    return {
      available: true,
      executablePath: envPath,
      source: 'env',
      installHint: 'Chromium located via CHROME_PATH.',
    };
  }

  for (const candidate of SYSTEM_CHROME_CANDIDATES) {
    if (isExecutableFile(candidate)) {
      return {
        available: true,
        executablePath: candidate,
        source: 'system',
        installHint: 'System Chromium/Chrome detected automatically.',
      };
    }
  }

  try {
    const pwPath = chromium.executablePath();
    if (pwPath && isExecutableFile(pwPath)) {
      return {
        available: true,
        executablePath: pwPath,
        source: 'playwright',
        installHint: 'Playwright Chromium binary detected.',
      };
    }
  } catch {
    // Default Playwright cache not populated
  }

  const cacheDirs = [
    process.env.PLAYWRIGHT_BROWSERS_PATH?.trim(),
    '/ms-playwright',
    path.join(os.homedir(), '.cache', 'ms-playwright'),
    '/root/.cache/ms-playwright',
  ].filter((d): d is string => Boolean(d));

  for (const dir of cacheDirs) {
    const found = scanPlaywrightDir(dir);
    if (found) {
      return {
        available: true,
        executablePath: found,
        source: 'playwright',
        installHint: `Playwright Chromium detected in ${dir}.`,
      };
    }
  }

  return {
    available: false,
    executablePath: null,
    source: 'none',
    installHint: 'npx playwright-core install --with-deps chromium',
  };
}

function isWithinActiveSchedule(config: GameConfig): boolean {
  const { schedule } = config.settings;
  if (!schedule.enabled) return true;
  const hour = new Date().getHours();
  if (schedule.startHour < schedule.endHour) {
    return hour >= schedule.startHour && hour < schedule.endHour;
  }
  return hour >= schedule.startHour || hour < schedule.endHour;
}

function extractTitle(html: string): string | null {
  const match = /<title[^>]*>([^<]{1,180})<\/title>/i.exec(html);
  if (!match) return null;
  return match[1].replace(/\s+/g, ' ').trim();
}

function detectHtml5Markers(html: string): boolean {
  return /<canvas\b|<iframe\b|webgl|playgama|unityinstance|createunityinstance|godot|phaser|construct/i.test(
    html
  );
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function pickActionForStrategy(strategy: AutomationStrategy): {
  type: 'key' | 'click' | 'move' | 'drag';
  label: string;
  key?: string;
  durationMs?: number;
} {
  switch (strategy) {
    case 'action-wasd': {
      const options = [
        { type: 'key' as const, key: 'KeyW', label: 'Hold W', durationMs: 360 },
        { type: 'key' as const, key: 'KeyA', label: 'Hold A', durationMs: 260 },
        { type: 'key' as const, key: 'KeyD', label: 'Hold D', durationMs: 280 },
        { type: 'key' as const, key: 'KeyS', label: 'Hold S', durationMs: 200 },
        { type: 'key' as const, key: 'Space', label: 'Press Space', durationMs: 120 },
      ];
      return options[Math.floor(Math.random() * options.length)];
    }
    case 'pointer-sweep': {
      const roll = Math.random();
      if (roll < 0.4) return { type: 'drag', label: 'Drag across game canvas' };
      if (roll < 0.75) return { type: 'move', label: 'Sweep pointer over canvas' };
      return { type: 'click', label: 'Click game canvas' };
    }
    case 'idle-keepalive': {
      return Math.random() < 0.7
        ? { type: 'move', label: 'Keepalive pointer nudge' }
        : { type: 'key', key: 'ArrowRight', label: 'Keepalive ArrowRight', durationMs: 90 };
    }
    case 'casual-arcade':
    default: {
      const options = [
        { type: 'key' as const, key: 'ArrowRight', label: 'Tap ArrowRight', durationMs: 200 },
        { type: 'key' as const, key: 'ArrowLeft', label: 'Tap ArrowLeft', durationMs: 200 },
        { type: 'key' as const, key: 'ArrowUp', label: 'Tap ArrowUp', durationMs: 160 },
        { type: 'key' as const, key: 'Space', label: 'Press Space', durationMs: 120 },
        { type: 'click' as const, label: 'Click game canvas' },
        { type: 'drag' as const, label: 'Drag across game canvas' },
      ];
      return options[Math.floor(Math.random() * options.length)];
    }
  }
}

export interface EngineOptions {
  /** Only for isolated automated tests against a local HTML5 fixture. Never set in production server.ts. */
  allowLoopbackForTest?: boolean;
  /** Override play duration (ms) for accelerated scheduler tests. */
  playDurationMsOverride?: number;
  /** Override idle duration (ms) for accelerated scheduler tests. */
  idleDurationMsOverride?: number;
  /** Override action interval (ms) for accelerated tests. */
  actionIntervalMsOverride?: number;
}

function parsePositiveEnvMs(name: string): number | null {
  const raw = process.env[name]?.trim();
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 250) return null;
  return Math.round(num);
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForProcessExit(pid: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return;
    await new Promise((r) => setTimeout(r, 80));
  }
}

export class AutomationEngine extends EventEmitter {
  private readonly store: ConfigStore;
  private readonly serverStartedAt: string;
  private readonly allowLoopbackForTest: boolean;
  private readonly playDurationMsOverride: number | null;
  private readonly idleDurationMsOverride: number | null;
  private readonly actionIntervalMsOverride: number | null;

  private browserDiagnostics: BrowserDiagnostics;
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private browserPid: number | null = null;

  private state: RuntimeState = 'idle';
  private cyclePhase: CyclePhase = 'none';
  private cycleNumber = 0;
  private phaseStartedAt: string | null = null;
  private phaseEndsAt: string | null = null;

  private sessionStartedAt: string | null = null;
  private currentSessionId: string | null = null;
  private sessionActionsSent = 0;
  private sessionChecksCompleted = 0;
  private consecutiveErrors = 0;
  private lastError: string | null = null;
  private lastActionAt: string | null = null;
  private lastActionLabel: string | null = null;
  private nextCycleAt: string | null = null;

  private canvasDetected = false;
  private startButtonClicked = false;
  private canvasChangedCount = 0;
  private lastCanvasHash: string | null = null;
  private frameCount = 0;
  private lastScreenshot: Buffer | null = null;
  private lastScreenshotAt: string | null = null;
  private lastProbe: ProbeSnapshot | null = null;

  private loopToken = 0;
  private transitionLock: Promise<void> = Promise.resolve();
  private actionTimer: ReturnType<typeof setTimeout> | null = null;
  private screenshotTimer: ReturnType<typeof setTimeout> | null = null;
  private phaseTimer: ReturnType<typeof setTimeout> | null = null;
  private scheduleWatchTimer: ReturnType<typeof setInterval> | null = null;
  private probeTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private shuttingDown = false;

  constructor(store: ConfigStore, options: EngineOptions = {}) {
    super();
    this.store = store;
    this.serverStartedAt = new Date().toISOString();
    this.allowLoopbackForTest = Boolean(options.allowLoopbackForTest);
    this.playDurationMsOverride =
      options.playDurationMsOverride ?? parsePositiveEnvMs('PLAYLOOP_TEST_PLAY_MS');
    this.idleDurationMsOverride =
      options.idleDurationMsOverride ?? parsePositiveEnvMs('PLAYLOOP_TEST_IDLE_MS');
    this.actionIntervalMsOverride =
      options.actionIntervalMsOverride ?? parsePositiveEnvMs('PLAYLOOP_TEST_ACTION_MS');
    this.browserDiagnostics = detectChromium();
  }

  private getEffectivePlayDurationMs(config: GameConfig): number {
    if (this.playDurationMsOverride !== null) return this.playDurationMsOverride;
    return Math.max(1, config.settings.playDurationMinutes) * 60_000;
  }

  private getEffectiveIdleDurationMs(config: GameConfig): number {
    if (this.idleDurationMsOverride !== null) return this.idleDurationMsOverride;
    return Math.max(1, config.settings.idleDurationMinutes) * 60_000;
  }

  private getEffectiveActionIntervalMs(config: GameConfig): number {
    if (this.actionIntervalMsOverride !== null) return this.actionIntervalMsOverride;
    return Math.max(800, config.settings.actionIntervalMs);
  }

  private getMaxConsecutiveRetries(config: GameConfig): number {
    return Math.max(3, config.settings.maxRetriesBeforeBackoff * 3);
  }

  private isAcceleratedTestMode(): boolean {
    return this.playDurationMsOverride !== null || this.idleDurationMsOverride !== null;
  }

  private runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.transitionLock.then(fn, fn);
    this.transitionLock = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private log(level: LogLevel, source: LogEntry['source'], message: string): void {
    const entry = this.store.appendLog({ level, source, message });
    this.emit('log', entry);
  }

  private emitStatus(): void {
    this.emit('status', this.getStatus());
  }

  getScreenshot(): { buffer: Buffer; capturedAt: string } | null {
    if (!this.lastScreenshot || !this.lastScreenshotAt) return null;
    return { buffer: this.lastScreenshot, capturedAt: this.lastScreenshotAt };
  }

  getStatus(): RuntimeStatus {
    const config = this.store.getConfig();
    const counters = this.store.getCounters();
    const mem = process.memoryUsage();
    const cpu = process.cpuUsage();
    const playDurationMs = this.getEffectivePlayDurationMs(config);
    const idleDurationMs = this.getEffectiveIdleDurationMs(config);

    return {
      state: this.state,
      engineMode: this.browserDiagnostics.available ? 'playwright' : 'monitor-only',
      browser: this.browserDiagnostics,
      serverStartedAt: this.serverStartedAt,
      sessionStartedAt: this.sessionStartedAt,
      currentSessionId: this.currentSessionId,
      cyclePhase: this.cyclePhase,
      cycleNumber: this.cycleNumber,
      phaseStartedAt: this.phaseStartedAt,
      phaseEndsAt: this.phaseEndsAt,
      playDurationMs,
      idleDurationMs,
      acceleratedTestMode: this.isAcceleratedTestMode(),
      totalActionsSent: counters.totalActionsSent,
      sessionActionsSent: this.sessionActionsSent,
      totalChecksCompleted: counters.totalChecksCompleted,
      totalRestarts: counters.totalRestarts,
      consecutiveErrors: this.consecutiveErrors,
      maxConsecutiveRetries: this.getMaxConsecutiveRetries(config),
      lastError: this.lastError,
      lastActionAt: this.lastActionAt,
      lastActionLabel: this.lastActionLabel,
      nextCycleAt: this.nextCycleAt,
      canvasDetected: this.canvasDetected,
      startButtonClicked: this.startButtonClicked,
      canvasChangedCount: this.canvasChangedCount,
      gameplayVerified: this.canvasDetected && this.canvasChangedCount > 0,
      frameCount: this.frameCount,
      hasScreenshot: this.lastScreenshot !== null,
      lastScreenshotAt: this.lastScreenshotAt,
      browserConnected: Boolean(this.browser?.isConnected()),
      browserPid: this.browserPid,
      memoryRssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
      cpuUserMs: Math.round(cpu.user / 1000),
      lastProbe: this.lastProbe,
    };
  }

  async startOnBoot(): Promise<void> {
    this.browserDiagnostics = detectChromium();
    const config = this.store.getConfig();

    if (this.browserDiagnostics.available) {
      this.log(
        'info',
        'system',
        `Headless Chromium detected (${this.browserDiagnostics.source}) at ${this.browserDiagnostics.executablePath}.`
      );
    } else {
      this.log(
        'warn',
        'system',
        'Chromium binary not found on this host. Running 24/7 URL reachability & scheduling monitor until Chromium is installed.'
      );
    }

    if (this.isAcceleratedTestMode()) {
      this.log(
        'warn',
        'scheduler',
        `Accelerated test mode active (play=${this.playDurationMsOverride ?? 'default'}ms, idle=${this.idleDurationMsOverride ?? 'default'}ms). Production config defaults remain 30m/30m.`
      );
    }

    this.scheduleWatchTimer = setInterval(() => {
      void this.reconcileSchedule();
    }, 60_000);

    if (config.gameUrl && config.automationEnabled && config.paused) {
      this.state = 'paused';
      this.cyclePhase = 'paused';
      this.log('info', 'scheduler', `Loaded saved game (${config.gameUrl}). Scheduler is currently paused.`);
      this.emitStatus();
    } else if (config.gameUrl && config.automationEnabled) {
      this.log('info', 'scheduler', `Auto-resuming saved game on boot: ${config.gameUrl}`);
      await this.start();
    } else if (config.gameUrl) {
      this.state = 'stopped';
      this.cyclePhase = 'none';
      this.log('info', 'config', `Loaded saved game URL (${config.gameUrl}). Automation is currently disabled.`);
      this.emitStatus();
    } else {
      this.state = 'idle';
      this.cyclePhase = 'none';
      this.log('info', 'system', 'Ready. Save a game URL to begin 24/7 automated execution.');
      this.emitStatus();
    }
  }

  private async reconcileSchedule(): Promise<void> {
    if (this.shuttingDown) return;
    const config = this.store.getConfig();
    if (!config.gameUrl || !config.automationEnabled || config.paused) return;

    const active = isWithinActiveSchedule(config);
    if (
      !active &&
      (this.state === 'running' ||
        this.state === 'probing' ||
        this.state === 'starting' ||
        this.state === 'idle-cycle')
    ) {
      this.log('info', 'scheduler', 'Outside configured active hours. Pausing automation session.');
      await this.runExclusive(async () => {
        this.loopToken += 1;
        this.clearTimers();
        await this.teardownSession('completed', 'Paused outside active schedule window');
        this.state = 'scheduled-pause';
        this.cyclePhase = 'paused';
        this.phaseEndsAt = null;
        this.nextCycleAt = null;
        this.emitStatus();
      });
    } else if (active && this.state === 'scheduled-pause') {
      this.log('info', 'scheduler', 'Entered configured active hours. Resuming automation automatically.');
      await this.start();
    }
  }

  async syncWithConfig(reason: string): Promise<void> {
    const config = this.store.getConfig();
    if (!config.gameUrl) {
      await this.stop('No game URL saved.');
      this.state = 'idle';
      this.cyclePhase = 'none';
      this.lastProbe = null;
      this.lastScreenshot = null;
      this.lastScreenshotAt = null;
      this.lastCanvasHash = null;
      this.canvasDetected = false;
      this.startButtonClicked = false;
      this.canvasChangedCount = 0;
      this.frameCount = 0;
      this.emitStatus();
      return;
    }

    if (!config.automationEnabled) {
      await this.stop(reason);
      return;
    }

    if (config.paused) {
      await this.pause(reason);
      return;
    }

    await this.restart(reason);
  }

  async start(): Promise<void> {
    return this.runExclusive(async () => {
      if (this.shuttingDown) return;
      const config = this.store.getConfig();
      if (!config.gameUrl) {
        this.state = 'idle';
        this.cyclePhase = 'none';
        this.emitStatus();
        return;
      }
      if (!config.automationEnabled || config.paused) {
        this.state = config.paused ? 'paused' : 'stopped';
        this.cyclePhase = config.paused ? 'paused' : 'none';
        this.emitStatus();
        return;
      }

      if (!isWithinActiveSchedule(config)) {
        this.state = 'scheduled-pause';
        this.cyclePhase = 'paused';
        this.log('info', 'scheduler', 'Waiting for configured active schedule window.');
        this.emitStatus();
        return;
      }

      // Guarantee zero duplicate sessions before starting
      this.clearTimers();
      this.loopToken += 1;
      const myToken = this.loopToken;
      await this.teardownSession('completed', 'Transitioning to next PLAYING cycle');

      this.browserDiagnostics = detectChromium();
      this.cycleNumber += 1;
      this.cyclePhase = 'playing';
      const nowIso = new Date().toISOString();
      this.phaseStartedAt = nowIso;
      this.lastError = null;
      this.sessionStartedAt = nowIso;
      this.sessionActionsSent = 0;
      this.sessionChecksCompleted = 0;
      this.canvasChangedCount = 0;
      this.startButtonClicked = false;
      this.lastCanvasHash = null;
      this.currentSessionId = crypto.randomUUID();

      const playMs = this.getEffectivePlayDurationMs(config);
      const idleMs = this.getEffectiveIdleDurationMs(config);
      if (config.settings.cycleEnabled) {
        const endIso = new Date(Date.now() + playMs).toISOString();
        this.phaseEndsAt = endIso;
        this.nextCycleAt = endIso;
      } else {
        this.phaseEndsAt = null;
        this.nextCycleAt = null;
      }

      const sessionRecord: SessionRecord = {
        id: this.currentSessionId,
        gameUrl: config.gameUrl,
        platform: config.platform || 'Web Game',
        mode: this.browserDiagnostics.available ? 'playwright' : 'monitor-only',
        cycleNumber: this.cycleNumber,
        startedAt: this.sessionStartedAt,
        endedAt: null,
        status: 'active',
        actionsSent: 0,
        checksCompleted: 0,
        canvasChanges: 0,
        startButtonClicked: false,
        lastHttpStatus: null,
        lastLatencyMs: null,
        note: config.settings.cycleEnabled
          ? `Cycle #${this.cycleNumber} PLAYING phase (${Math.round(playMs / 1000)}s play / ${Math.round(idleMs / 1000)}s idle)`
          : `Cycle #${this.cycleNumber} continuous run`,
      };
      this.store.recordSessionStart(sessionRecord);

      if (config.settings.cycleEnabled) {
        this.log(
          'info',
          'scheduler',
          `Cycle #${this.cycleNumber}: Entering PLAYING phase for ${this.formatPhaseDuration(playMs)}.`
        );
        this.phaseTimer = setTimeout(() => {
          void this.enterIdleCycle(myToken);
        }, playMs);
      }

      if (this.browserDiagnostics.available) {
        await this.startPlaywrightSession(config, myToken);
      } else {
        await this.startMonitorSession(config, myToken);
      }
    });
  }

  private async enterIdleCycle(token: number): Promise<void> {
    await this.runExclusive(async () => {
      if (token !== this.loopToken || this.shuttingDown) return;
      const config = this.store.getConfig();
      if (!config.gameUrl || !config.automationEnabled || config.paused) return;

      this.clearTimers();
      this.loopToken += 1;
      const idleToken = this.loopToken;

      const idleMs = this.getEffectiveIdleDurationMs(config);
      await this.teardownSession(
        'completed',
        `Cycle #${this.cycleNumber} PLAYING phase completed; entering IDLE cooldown`
      );

      this.store.incrementCyclesCompleted(1);
      this.state = 'idle-cycle';
      this.cyclePhase = 'idle';
      this.phaseStartedAt = new Date().toISOString();
      const endIso = new Date(Date.now() + idleMs).toISOString();
      this.phaseEndsAt = endIso;
      this.nextCycleAt = endIso;
      this.lastActionLabel = 'Idle cooldown (browser closed)';

      this.log(
        'info',
        'scheduler',
        `Cycle #${this.cycleNumber}: Browser closed cleanly. Entering IDLE phase for ${this.formatPhaseDuration(idleMs)}.`
      );
      this.emitStatus();

      this.phaseTimer = setTimeout(() => {
        if (idleToken === this.loopToken && !this.shuttingDown) {
          void this.start();
        }
      }, idleMs);
    });
  }

  async pause(reason = 'Paused by user'): Promise<void> {
    return this.runExclusive(async () => {
      this.loopToken += 1;
      this.clearTimers();
      await this.teardownSession('stopped', reason);
      this.state = 'paused';
      this.cyclePhase = 'paused';
      this.phaseEndsAt = null;
      this.nextCycleAt = null;
      this.lastActionLabel = 'Paused';
      this.log('info', 'scheduler', reason);
      this.emitStatus();
    });
  }

  async resume(reason = 'Resumed by user'): Promise<void> {
    this.log('info', 'scheduler', reason);
    await this.start();
  }

  async stop(reason = 'Stopped by user'): Promise<void> {
    return this.runExclusive(async () => {
      this.loopToken += 1;
      this.clearTimers();
      await this.teardownSession('stopped', reason);
      this.state = this.store.getConfig().gameUrl ? 'stopped' : 'idle';
      this.cyclePhase = 'none';
      this.phaseStartedAt = null;
      this.phaseEndsAt = null;
      this.nextCycleAt = null;
      this.log('info', 'scheduler', reason);
      this.emitStatus();
    });
  }

  async restart(reason = 'Manual restart requested'): Promise<void> {
    if (this.shuttingDown) return;
    this.store.incrementRestarts(1);
    this.consecutiveErrors = 0;
    await this.runExclusive(async () => {
      this.loopToken += 1;
      this.clearTimers();
      await this.teardownSession('completed', reason);
      this.log('info', 'scheduler', `Restarting automation cycle: ${reason}`);
    });
    await this.start();
  }

  async runImmediateProbeOrCapture(): Promise<ProbeSnapshot | null> {
    const config = this.store.getConfig();
    if (!config.gameUrl) return null;

    if (this.page && this.state === 'running') {
      await this.captureScreenshot();
      await this.performOneInputStep(config);
      await this.captureScreenshot();
      return this.lastProbe;
    }

    const probe = await this.performSafeHttpProbe(config.gameUrl);
    this.lastProbe = probe;
    this.store.incrementChecks(1);
    this.sessionChecksCompleted += 1;
    if (this.currentSessionId) {
      this.store.updateSession(this.currentSessionId, {
        checksCompleted: this.sessionChecksCompleted,
        lastHttpStatus: probe.statusCode,
        lastLatencyMs: probe.latencyMs,
      });
    }
    if (probe.reachable) {
      this.log(
        'info',
        'probe',
        `Reachable (${probe.statusCode ?? 'OK'}) in ${probe.latencyMs ?? 0}ms${probe.hasCanvasOrIframe ? ' · HTML5 game markers detected' : ''}.`
      );
    } else {
      this.log('warn', 'probe', `Probe failed: ${probe.error ?? 'Unknown network error'}`);
    }
    this.emitStatus();
    return probe;
  }

  /** Helper used by tests to simulate a real browser process crash cleanly. */
  async simulateBrowserCrashForTest(): Promise<boolean> {
    if (!this.browserPid) return false;
    try {
      process.kill(this.browserPid, 'SIGKILL');
      return true;
    } catch {
      return false;
    }
  }

  private formatPhaseDuration(ms: number): string {
    if (ms >= 60_000) {
      return `${Math.round(ms / 60_000)}m`;
    }
    return `${(ms / 1000).toFixed(1)}s`;
  }

  private async isUrlAllowed(url: string): Promise<boolean> {
    if (this.allowLoopbackForTest) {
      try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
      } catch {
        return false;
      }
    }
    return isSafeOutboundUrl(url);
  }

  private async startMonitorSession(config: GameConfig, token: number): Promise<void> {
    this.state = 'probing';
    this.emitStatus();

    const executeCycle = async () => {
      if (token !== this.loopToken || this.shuttingDown || !config.gameUrl) return;
      const latestConfig = this.store.getConfig();
      if (!latestConfig.gameUrl || !latestConfig.automationEnabled || latestConfig.paused) return;

      const probe = await this.performSafeHttpProbe(latestConfig.gameUrl);
      if (token !== this.loopToken || this.shuttingDown) return;

      this.lastProbe = probe;
      this.store.incrementChecks(1);
      this.sessionChecksCompleted += 1;
      this.lastActionAt = probe.checkedAt;

      if (probe.reachable) {
        this.consecutiveErrors = 0;
        this.lastError = null;
        this.canvasDetected = probe.hasCanvasOrIframe;
        this.lastActionLabel = `HTTP ${probe.statusCode ?? 200} probe (${probe.latencyMs ?? 0}ms)`;
        this.state = 'probing';
        if (this.currentSessionId) {
          this.store.updateSession(this.currentSessionId, {
            checksCompleted: this.sessionChecksCompleted,
            lastHttpStatus: probe.statusCode,
            lastLatencyMs: probe.latencyMs,
            note: probe.hasCanvasOrIframe
              ? 'Reachable · HTML5 canvas/iframe detected'
              : 'Reachable · awaiting Chromium for input automation',
          });
        }
        this.log(
          'info',
          'probe',
          `Verified ${latestConfig.platform || 'game'} endpoint: HTTP ${probe.statusCode ?? 200} in ${probe.latencyMs ?? 0}ms.`
        );
      } else {
        this.consecutiveErrors += 1;
        this.lastError = probe.error;
        this.lastActionLabel = 'Probe failed';
        this.state = 'reconnecting';
        if (this.currentSessionId) {
          this.store.updateSession(this.currentSessionId, {
            checksCompleted: this.sessionChecksCompleted,
            lastHttpStatus: probe.statusCode,
            lastLatencyMs: probe.latencyMs,
            note: `Probe failed: ${probe.error ?? 'unreachable'}`,
          });
        }
        this.log(
          'warn',
          'probe',
          `Endpoint unreachable (attempt ${this.consecutiveErrors}): ${probe.error ?? 'unknown error'}`
        );
      }

      const baseMs = Math.max(10, latestConfig.settings.probeIntervalSeconds) * 1000;
      const delayMs =
        this.consecutiveErrors > 0
          ? Math.min(baseMs * Math.pow(1.5, Math.min(this.consecutiveErrors, 5)), 5 * 60_000)
          : baseMs;
      this.emitStatus();

      this.probeTimer = setTimeout(() => {
        void executeCycle();
      }, delayMs);
    };

    await executeCycle();
  }

  private async startPlaywrightSession(config: GameConfig, token: number): Promise<void> {
    if (!config.gameUrl) return;
    this.state = 'starting';
    this.emitStatus();

    try {
      const safe = await this.isUrlAllowed(config.gameUrl);
      if (!safe) {
        throw new Error('Blocked navigation: target URL resolved to a restricted address.');
      }

      const args = [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu-sandbox',
        '--ignore-gpu-blocklist',
        '--autoplay-policy=no-user-gesture-required',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
      ];
      if (config.settings.muteAudio) {
        args.push('--mute-audio');
      }

      this.log('info', 'browser', `Launching headless Chromium for ${config.gameUrl}`);
      const launchedBrowser = await chromium.launch({
        headless: true,
        executablePath: this.browserDiagnostics.executablePath ?? undefined,
        args,
      });

      // If stopped/cancelled while launching, close immediately so no orphan browser stays alive
      if (token !== this.loopToken || this.shuttingDown) {
        await launchedBrowser.close().catch(() => undefined);
        return;
      }

      this.browser = launchedBrowser;
      const browserWithProc = launchedBrowser as unknown as {
        process?: () => { pid?: number } | null;
      };
      this.browserPid =
        typeof browserWithProc.process === 'function'
          ? (browserWithProc.process()?.pid ?? null)
          : null;

      this.browser.on('disconnected', () => {
        if (token === this.loopToken && !this.shuttingDown) {
          this.handleRuntimeFailure(token, 'Chromium process disconnected unexpectedly.');
        }
      });

      this.context = await this.browser.newContext({
        viewport: {
          width: config.settings.viewportWidth,
          height: config.settings.viewportHeight,
        },
        userAgent:
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      });

      await this.context.route('**/*', async (route) => {
        const reqUrl = route.request().url();
        if (
          reqUrl.startsWith('data:') ||
          reqUrl.startsWith('blob:') ||
          reqUrl.startsWith('about:')
        ) {
          await route.continue();
          return;
        }
        const ok = await this.isUrlAllowed(reqUrl);
        if (!ok) {
          await route.abort('blockedbyclient');
          return;
        }
        await route.continue();
      });

      this.page = await this.context.newPage();
      this.page.on('crash', () => {
        if (token === this.loopToken && !this.shuttingDown) {
          this.handleRuntimeFailure(token, 'Browser tab crashed.');
        }
      });

      const navStart = Date.now();
      const response = await this.page.goto(config.gameUrl, {
        waitUntil: 'domcontentloaded',
        timeout: 45_000,
      });
      const latencyMs = Date.now() - navStart;
      if (token !== this.loopToken || this.shuttingDown) return;

      const status = response?.status() ?? null;
      const pageTitle = await this.page.title().catch(() => null);
      this.frameCount = this.page.frames().length;
      this.canvasDetected = await this.detectCanvasAcrossFrames(this.page);

      this.lastProbe = {
        checkedAt: new Date().toISOString(),
        reachable: response ? response.ok() : true,
        statusCode: status,
        latencyMs,
        contentType: response?.headers()['content-type'] ?? null,
        finalUrl: this.page.url(),
        detectedTitle: pageTitle || null,
        hasCanvasOrIframe: this.canvasDetected || this.frameCount > 1,
        error: null,
      };

      this.store.incrementChecks(1);
      this.sessionChecksCompleted += 1;
      this.consecutiveErrors = 0;
      this.state = 'running';

      this.log(
        'info',
        'browser',
        `Loaded ${pageTitle || config.gameUrl} (${latencyMs}ms, PID=${this.browserPid ?? 'n/a'}, ${this.frameCount} frame(s), canvas=${this.canvasDetected ? 'yes' : 'no'}).`
      );

      // Give HTML5 game assets time to render controls
      await new Promise((resolve) => setTimeout(resolve, this.isAcceleratedTestMode() ? 450 : 2500));
      if (token !== this.loopToken || this.shuttingDown) return;

      if (config.settings.autoClickStart) {
        const clicked = await this.tryClickStartButtons(this.page);
        if (clicked) {
          this.startButtonClicked = true;
          await new Promise((resolve) => setTimeout(resolve, this.isAcceleratedTestMode() ? 250 : 800));
        }
      }

      if (!this.canvasDetected) {
        this.canvasDetected = await this.detectCanvasAcrossFrames(this.page);
      }

      await this.captureScreenshot();

      if (this.currentSessionId) {
        this.store.updateSession(this.currentSessionId, {
          lastHttpStatus: status,
          lastLatencyMs: latencyMs,
          checksCompleted: this.sessionChecksCompleted,
          startButtonClicked: this.startButtonClicked,
          note: `Loaded in Chromium (${latencyMs}ms)${this.canvasDetected ? ' · canvas active' : ''}`,
        });
      }

      this.emitStatus();
      this.scheduleNextAction(token);
      this.scheduleNextScreenshot(token);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start headless browser session.';
      this.handleRuntimeFailure(token, msg);
    }
  }

  private async detectCanvasAcrossFrames(page: Page): Promise<boolean> {
    for (const frame of page.frames()) {
      try {
        const count = await frame.locator('canvas').count();
        if (count > 0) return true;
      } catch {
        // Cross-origin or detached frame
      }
    }
    return false;
  }

  private async findPrimaryCanvasBox(
    page: Page
  ): Promise<{ x: number; y: number; width: number; height: number } | null> {
    let best: { x: number; y: number; width: number; height: number } | null = null;
    let bestArea = 0;

    for (const frame of page.frames()) {
      try {
        const canvases = frame.locator('canvas');
        const count = Math.min(await canvases.count(), 10);
        for (let i = 0; i < count; i += 1) {
          const canvas = canvases.nth(i);
          if (!(await canvas.isVisible().catch(() => false))) continue;
          const box = await canvas.boundingBox();
          if (!box || box.width < 120 || box.height < 90) continue;
          const area = box.width * box.height;
          if (area > bestArea) {
            bestArea = area;
            best = box;
          }
        }
      } catch {
        // Skip detached/restricted frame
      }
    }
    return best;
  }

  private async focusGameCanvas(page: Page): Promise<void> {
    const box = await this.findPrimaryCanvasBox(page);
    if (box) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }
  }

  private async tryClickStartButtons(page: Page): Promise<boolean> {
    for (const frame of page.frames()) {
      if (await this.tryClickStartInFrame(frame)) {
        return true;
      }
    }
    return false;
  }

  private async tryClickStartInFrame(frame: Frame): Promise<boolean> {
    try {
      const candidates = frame.locator('button, [role="button"], a');
      const count = Math.min(await candidates.count(), 40);
      for (let i = 0; i < count; i += 1) {
        const el = candidates.nth(i);
        const visible = await el.isVisible().catch(() => false);
        if (!visible) continue;
        const text = (await el.innerText().catch(() => '')).trim();
        if (text && START_BUTTON_PATTERNS.some((re) => re.test(text))) {
          await el.click({ timeout: 3000 }).catch(() => undefined);
          this.log('info', 'browser', `Auto-clicked start control "${text}".`);
          return true;
        }
      }
    } catch {
      // Frame unavailable
    }
    return false;
  }

  private scheduleNextAction(token: number): void {
    const config = this.store.getConfig();
    const baseMs = this.getEffectiveActionIntervalMs(config);
    const delayMs = this.isAcceleratedTestMode()
      ? baseMs
      : Math.max(800, Math.round(baseMs * randomBetween(0.85, 1.25)));

    this.actionTimer = setTimeout(async () => {
      if (token !== this.loopToken || this.shuttingDown || !this.page) return;
      await this.performOneInputStep(this.store.getConfig());
      if (token === this.loopToken && !this.shuttingDown && this.state === 'running') {
        this.scheduleNextAction(token);
      }
    }, delayMs);
  }

  private async performOneInputStep(config: GameConfig): Promise<void> {
    if (!this.page) return;
    try {
      this.frameCount = this.page.frames().length;
      if (!this.canvasDetected) {
        this.canvasDetected = await this.detectCanvasAcrossFrames(this.page);
      }

      // On first input step, focus canvas so keyboard events hit the game directly
      if (this.sessionActionsSent === 0 && this.canvasDetected) {
        await this.focusGameCanvas(this.page);
      }

      const action = pickActionForStrategy(config.settings.strategy);
      const canvasBox = await this.findPrimaryCanvasBox(this.page);
      const targetBox = canvasBox ?? {
        x: Math.round(config.settings.viewportWidth * 0.2),
        y: Math.round(config.settings.viewportHeight * 0.2),
        width: Math.round(config.settings.viewportWidth * 0.5),
        height: Math.round(config.settings.viewportHeight * 0.5),
      };

      const pointInside = (minRatio = 0.16, maxRatio = 0.84) => ({
        x: Math.round(targetBox.x + targetBox.width * randomBetween(minRatio, maxRatio)),
        y: Math.round(targetBox.y + targetBox.height * randomBetween(minRatio, maxRatio)),
      });

      if (action.type === 'key' && action.key) {
        await this.page.keyboard.down(action.key);
        await new Promise((r) => setTimeout(r, action.durationMs ?? 150));
        await this.page.keyboard.up(action.key);
      } else if (action.type === 'click') {
        const pt = pointInside(0.2, 0.8);
        await this.page.mouse.click(pt.x, pt.y);
      } else if (action.type === 'drag') {
        const start = pointInside(0.22, 0.72);
        const horizontal = Math.random() < 0.65;
        const dx = horizontal ? randomBetween(-targetBox.width * 0.22, targetBox.width * 0.28) : 0;
        const dy = horizontal ? 0 : randomBetween(-targetBox.height * 0.22, targetBox.height * 0.22);
        const endX = Math.max(targetBox.x + 12, Math.min(targetBox.x + targetBox.width - 12, Math.round(start.x + dx)));
        const endY = Math.max(targetBox.y + 12, Math.min(targetBox.y + targetBox.height - 12, Math.round(start.y + dy)));
        await this.page.mouse.move(start.x, start.y);
        await this.page.mouse.down();
        await this.page.mouse.move(endX, endY, { steps: 10 });
        await this.page.mouse.up();
      } else {
        const pt = pointInside(0.18, 0.82);
        await this.page.mouse.move(pt.x, pt.y, { steps: 6 });
      }

      this.store.incrementActions(1);
      this.sessionActionsSent += 1;
      this.lastActionAt = new Date().toISOString();
      this.lastActionLabel = action.label;

      if (this.isAcceleratedTestMode()) {
        await this.captureScreenshot();
      }

      if (this.currentSessionId) {
        this.store.updateSession(this.currentSessionId, {
          actionsSent: this.sessionActionsSent,
          canvasChanges: this.canvasChangedCount,
          startButtonClicked: this.startButtonClicked,
        });
      }
      this.emitStatus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Input automation step failed.';
      this.log('warn', 'browser', msg);
    }
  }

  private scheduleNextScreenshot(token: number): void {
    const config = this.store.getConfig();
    const intervalMs = this.isAcceleratedTestMode()
      ? Math.max(1000, this.getEffectiveActionIntervalMs(config) * 2)
      : Math.max(5, config.settings.screenshotIntervalSeconds) * 1000;

    this.screenshotTimer = setTimeout(async () => {
      if (token !== this.loopToken || this.shuttingDown || !this.page) return;
      await this.captureScreenshot();
      if (token === this.loopToken && !this.shuttingDown && this.state === 'running') {
        this.scheduleNextScreenshot(token);
      }
    }, intervalMs);
  }

  private async captureScreenshot(): Promise<void> {
    if (!this.page) return;
    try {
      const buffer = await this.page.screenshot({ type: 'png', fullPage: false, timeout: 10_000 });
      const hash = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 16);
      if (this.lastCanvasHash && this.lastCanvasHash !== hash) {
        this.canvasChangedCount += 1;
      }
      this.lastCanvasHash = hash;
      this.lastScreenshot = buffer;
      this.lastScreenshotAt = new Date().toISOString();
      if (this.currentSessionId) {
        this.store.updateSession(this.currentSessionId, {
          canvasChanges: this.canvasChangedCount,
        });
      }
      this.emitStatus();
    } catch {
      // Ignore transient capture failure during page transitions
    }
  }

  private handleRuntimeFailure(token: number, message: string): void {
    if (token !== this.loopToken || this.shuttingDown) return;
    this.consecutiveErrors += 1;
    this.lastError = message;
    this.state = 'error';
    this.log('error', 'browser', message);

    const config = this.store.getConfig();
    const maxTotal = this.getMaxConsecutiveRetries(config);

    void this.runExclusive(async () => {
      this.clearTimers();
      await this.teardownSession('failed', message);
      if (token !== this.loopToken || this.shuttingDown) return;

      if (!config.automationEnabled || config.paused || !config.settings.autoRestartOnError) {
        this.emitStatus();
        return;
      }

      if (this.consecutiveErrors > maxTotal) {
        this.state = 'error';
        this.nextCycleAt = null;
        this.log(
          'error',
          'scheduler',
          `Reached max consecutive retry limit (${maxTotal}). Halting automatic retries to protect server CPU/RAM. Click Restart Session to retry.`
        );
        this.emitStatus();
        return;
      }

      const maxFast = Math.max(1, config.settings.maxRetriesBeforeBackoff);
      const backoffSec = this.isAcceleratedTestMode()
        ? 1
        : this.consecutiveErrors <= maxFast
          ? 10 * this.consecutiveErrors
          : Math.min(30 * Math.pow(2, this.consecutiveErrors - maxFast), 300);

      this.state = 'reconnecting';
      this.nextCycleAt = new Date(Date.now() + backoffSec * 1000).toISOString();
      this.log(
        'info',
        'scheduler',
        `Auto-recovery scheduled in ${backoffSec}s (retry ${this.consecutiveErrors}/${maxTotal}).`
      );
      this.emitStatus();

      this.retryTimer = setTimeout(() => {
        if (token === this.loopToken && !this.shuttingDown) {
          this.store.incrementRestarts(1);
          void this.start();
        }
      }, backoffSec * 1000);
    });
  }

  private async performSafeHttpProbe(initialUrl: string): Promise<ProbeSnapshot> {
    const checkedAt = new Date().toISOString();
    const startMs = Date.now();
    let currentUrl = initialUrl;

    try {
      for (let hop = 0; hop < 4; hop += 1) {
        const safe = await this.isUrlAllowed(currentUrl);
        if (!safe) {
          return {
            checkedAt,
            reachable: false,
            statusCode: null,
            latencyMs: Date.now() - startMs,
            contentType: null,
            finalUrl: currentUrl,
            detectedTitle: null,
            hasCanvasOrIframe: false,
            error: 'Blocked redirect or target pointing to a restricted address.',
          };
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 12_000);
        try {
          const response = await fetch(currentUrl, {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent': 'RamyamPlayLoop/1.0 (+self-hosted-game-automation)',
              Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
            },
          });

          if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get('location');
            if (location) {
              currentUrl = new URL(location, currentUrl).toString();
              continue;
            }
          }

          const latencyMs = Date.now() - startMs;
          const contentType = response.headers.get('content-type');
          let bodyPreview = '';
          if (contentType && contentType.includes('text/html')) {
            bodyPreview = (await response.text()).slice(0, 60_000);
          }

          return {
            checkedAt,
            reachable: response.status >= 200 && response.status < 400,
            statusCode: response.status,
            latencyMs,
            contentType,
            finalUrl: currentUrl,
            detectedTitle: bodyPreview ? extractTitle(bodyPreview) : null,
            hasCanvasOrIframe: bodyPreview ? detectHtml5Markers(bodyPreview) : false,
            error: response.status >= 400 ? `HTTP ${response.status}` : null,
          };
        } finally {
          clearTimeout(timeout);
        }
      }

      return {
        checkedAt,
        reachable: false,
        statusCode: null,
        latencyMs: Date.now() - startMs,
        contentType: null,
        finalUrl: currentUrl,
        detectedTitle: null,
        hasCanvasOrIframe: false,
        error: 'Too many redirects.',
      };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.name === 'AbortError'
            ? 'Request timed out (12s)'
            : err.message
          : 'Network error';
      return {
        checkedAt,
        reachable: false,
        statusCode: null,
        latencyMs: Date.now() - startMs,
        contentType: null,
        finalUrl: currentUrl,
        detectedTitle: null,
        hasCanvasOrIframe: false,
        error: msg,
      };
    }
  }

  private clearTimers(): void {
    if (this.actionTimer) {
      clearTimeout(this.actionTimer);
      this.actionTimer = null;
    }
    if (this.screenshotTimer) {
      clearTimeout(this.screenshotTimer);
      this.screenshotTimer = null;
    }
    if (this.phaseTimer) {
      clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
    if (this.probeTimer) {
      clearTimeout(this.probeTimer);
      this.probeTimer = null;
    }
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private async teardownSession(
    finalStatus: SessionRecord['status'],
    note: string
  ): Promise<void> {
    if (this.currentSessionId) {
      this.store.updateSession(this.currentSessionId, {
        status: finalStatus,
        endedAt: new Date().toISOString(),
        actionsSent: this.sessionActionsSent,
        checksCompleted: this.sessionChecksCompleted,
        canvasChanges: this.canvasChangedCount,
        startButtonClicked: this.startButtonClicked,
        note,
      });
      this.currentSessionId = null;
    }

    const pageToClose = this.page;
    const contextToClose = this.context;
    const browserToClose = this.browser;
    const pidToReap = this.browserPid;

    this.page = null;
    this.context = null;
    this.browser = null;
    this.browserPid = null;

    await Promise.race([
      (async () => {
        await pageToClose?.close().catch(() => undefined);
        await contextToClose?.close().catch(() => undefined);
        await browserToClose?.close().catch(() => undefined);
      })(),
      new Promise<void>((resolve) => setTimeout(resolve, 4000)),
    ]);

    // Ensure no orphan Chromium process survives a hung shutdown
    if (pidToReap && isPidAlive(pidToReap)) {
      try {
        process.kill(pidToReap, 'SIGKILL');
      } catch {
        // Already exited
      }
      await waitForProcessExit(pidToReap, 1500);
    }
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    this.loopToken += 1;
    this.clearTimers();
    if (this.scheduleWatchTimer) {
      clearInterval(this.scheduleWatchTimer);
      this.scheduleWatchTimer = null;
    }
    await this.teardownSession('completed', 'Server shutting down gracefully (config preserved)');
    await this.store.flushHistoryNow();
  }
}
