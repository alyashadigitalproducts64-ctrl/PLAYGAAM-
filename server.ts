import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { AutomationEngine } from './server/automationEngine.ts';
import { ConfigStore } from './server/configStore.ts';
import { DEPLOYMENT_FILES } from './server/deploymentTemplates.ts';
import { deriveGameLabel, validateGameUrlStrict } from './server/urlSecurity.ts';

const parsedPort = Number(process.env.PORT);
const PORT =
  Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
    ? parsedPort
    : 3000;
const HOST = process.env.HOST?.trim() || '0.0.0.0';
const ACCESS_TOKEN = process.env.PLAYLOOP_ACCESS_TOKEN?.trim() || '';

const urlBodySchema = z.object({
  url: z.string().min(1).max(2048),
  label: z.string().max(120).optional(),
  autoEnable: z.boolean().optional(),
});

const automationToggleSchema = z.object({
  enabled: z.boolean(),
});

const settingsSchema = z.object({
  strategy: z
    .enum(['casual-arcade', 'action-wasd', 'pointer-sweep', 'idle-keepalive'])
    .optional(),
  cycleEnabled: z.boolean().optional(),
  playDurationMinutes: z.number().int().min(1).max(240).optional(),
  idleDurationMinutes: z.number().int().min(1).max(240).optional(),
  actionIntervalMs: z.number().int().min(800).max(60000).optional(),
  probeIntervalSeconds: z.number().int().min(10).max(3600).optional(),
  sessionRotationMinutes: z.number().int().min(5).max(1440).optional(),
  screenshotIntervalSeconds: z.number().int().min(5).max(300).optional(),
  viewportWidth: z.number().int().min(640).max(1920).optional(),
  viewportHeight: z.number().int().min(480).max(1080).optional(),
  muteAudio: z.boolean().optional(),
  autoClickStart: z.boolean().optional(),
  autoRestartOnError: z.boolean().optional(),
  maxRetriesBeforeBackoff: z.number().int().min(1).max(10).optional(),
  schedule: z
    .object({
      enabled: z.boolean().optional(),
      startHour: z.number().int().min(0).max(23).optional(),
      endHour: z.number().int().min(1).max(24).optional(),
      timezoneLabel: z.string().max(64).optional(),
    })
    .optional(),
});

function timingSafeTokenMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function requireAccessToken(req: Request, res: Response, next: NextFunction): void {
  if (!ACCESS_TOKEN) {
    next();
    return;
  }
  const authHeader = req.headers.authorization || '';
  const match = /^Bearer\s+(.+)$/i.exec(authHeader);
  if (!match || !timingSafeTokenMatch(match[1].trim(), ACCESS_TOKEN)) {
    res.status(401).json({ error: 'Valid Bearer access token required.' });
    return;
  }
  next();
}

async function bootstrap() {
  const store = new ConfigStore();
  const initInfo = await store.init();
  const engine = new AutomationEngine(store);

  if (initInfo.restoredFromBackup) {
    store.appendLog({
      level: 'warn',
      source: 'config',
      message: 'Primary config.json was unreadable; automatically restored saved state from config.backup.json.',
    });
  } else if (initInfo.existedOnDisk) {
    const existing = store.getConfig();
    store.appendLog({
      level: 'info',
      source: 'config',
      message: existing.gameUrl
        ? `Loaded persisted config.json with saved game: ${existing.gameUrl}`
        : 'Loaded persisted config.json (no game URL configured yet).',
    });
  } else {
    store.appendLog({
      level: 'info',
      source: 'config',
      message: `Initialized persistent config.json at ${store.configPath}`,
    });
  }

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  const buildStatusPayload = () => ({
    config: store.getConfig(),
    runtime: engine.getStatus(),
    storage: store.getStorageInfo(Boolean(ACCESS_TOKEN)),
  });

  // Health check for Docker, systemd, and RAMYAM Cloud monitors
  app.get('/api/health', (_req, res) => {
    const runtime = engine.getStatus();
    const config = store.getConfig();
    res.json({
      ok: true,
      state: runtime.state,
      engineMode: runtime.engineMode,
      cyclePhase: runtime.cyclePhase,
      cycleNumber: runtime.cycleNumber,
      hasSavedGame: Boolean(config.gameUrl),
      automationEnabled: config.automationEnabled,
      paused: config.paused,
      browserAvailable: runtime.browser.available,
      browserPid: runtime.browserPid,
      memoryRssMb: runtime.memoryRssMb,
      serverStartedAt: runtime.serverStartedAt,
    });
  });

  app.get('/api/status', requireAccessToken, (_req, res) => {
    res.json(buildStatusPayload());
  });

  app.get('/api/config', requireAccessToken, (_req, res) => {
    res.json({
      config: store.getConfig(),
      storage: store.getStorageInfo(Boolean(ACCESS_TOKEN)),
    });
  });

  app.get('/api/config/export', requireAccessToken, (_req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="config.json"');
    res.send(JSON.stringify(store.getConfig(), null, 2) + '\n');
  });

  app.put('/api/config/url', requireAccessToken, async (req, res) => {
    const parsed = urlBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please provide a valid game URL.' });
      return;
    }

    const validation = await validateGameUrlStrict(parsed.data.url);
    if (!validation.valid || !validation.normalizedUrl) {
      res.status(400).json({ error: validation.error || 'Invalid game URL.' });
      return;
    }

    const previous = store.getConfig();
    const label =
      parsed.data.label && parsed.data.label.trim().length > 0
        ? parsed.data.label.trim()
        : deriveGameLabel(validation.normalizedUrl);
    const platform = validation.platform || 'Web Game';

    await store.saveGameUrl(validation.normalizedUrl, label, platform);
    if (typeof parsed.data.autoEnable === 'boolean') {
      await store.setAutomationEnabled(parsed.data.autoEnable);
    }

    const actionWord = previous.gameUrl ? 'Updated' : 'Saved';
    const entry = store.appendLog({
      level: 'info',
      source: 'config',
      message: `${actionWord} game URL permanently in config.json: ${validation.normalizedUrl} (${platform})`,
    });
    engine.emit('log', entry);

    await engine.syncWithConfig(`${actionWord} game URL`);
    res.json(buildStatusPayload());
  });

  app.delete('/api/config/url', requireAccessToken, async (_req, res) => {
    const previous = store.getConfig();
    await store.removeGameUrl();
    const entry = store.appendLog({
      level: 'info',
      source: 'config',
      message: previous.gameUrl
        ? `Removed saved game URL by user action: ${previous.gameUrl}`
        : 'Removed saved game URL.',
    });
    engine.emit('log', entry);
    await engine.syncWithConfig('Game URL removed by user');
    res.json(buildStatusPayload());
  });

  app.put('/api/config/automation', requireAccessToken, async (req, res) => {
    const parsed = automationToggleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid automation toggle payload.' });
      return;
    }

    const current = store.getConfig();
    if (parsed.data.enabled && !current.gameUrl) {
      res.status(400).json({ error: 'Save a game URL before enabling automation.' });
      return;
    }

    const updated = await store.setAutomationEnabled(parsed.data.enabled);
    const entry = store.appendLog({
      level: 'info',
      source: 'config',
      message: updated.automationEnabled
        ? 'Automation enabled and persisted to config.json.'
        : 'Automation disabled and persisted to config.json.',
    });
    engine.emit('log', entry);

    await engine.syncWithConfig(
      updated.automationEnabled ? 'Automation enabled by user' : 'Automation disabled by user'
    );
    res.json(buildStatusPayload());
  });

  app.put('/api/config/settings', requireAccessToken, async (req, res) => {
    const parsed = settingsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid automation settings provided.' });
      return;
    }

    const schedulePatch = parsed.data.schedule
      ? {
          enabled: parsed.data.schedule.enabled ?? store.getConfig().settings.schedule.enabled,
          startHour:
            parsed.data.schedule.startHour ?? store.getConfig().settings.schedule.startHour,
          endHour: parsed.data.schedule.endHour ?? store.getConfig().settings.schedule.endHour,
          timezoneLabel:
            parsed.data.schedule.timezoneLabel ??
            store.getConfig().settings.schedule.timezoneLabel,
        }
      : undefined;

    await store.updateSettings({
      ...parsed.data,
      schedule: schedulePatch,
    });
    const entry = store.appendLog({
      level: 'info',
      source: 'config',
      message: 'Updated automation settings and saved to config.json.',
    });
    engine.emit('log', entry);

    if (store.getConfig().automationEnabled) {
      await engine.restart('Applied updated automation settings');
    } else {
      engine.emit('status', engine.getStatus());
    }
    res.json(buildStatusPayload());
  });

  app.post('/api/automation/pause', requireAccessToken, async (_req, res) => {
    const current = store.getConfig();
    if (!current.gameUrl) {
      res.status(400).json({ error: 'Save a game URL first.' });
      return;
    }
    if (!current.automationEnabled) {
      res.status(400).json({ error: 'Automation is currently disabled.' });
      return;
    }
    await store.setPaused(true);
    await engine.pause('Automation paused by user');
    res.json(buildStatusPayload());
  });

  app.post('/api/automation/resume', requireAccessToken, async (_req, res) => {
    const current = store.getConfig();
    if (!current.gameUrl) {
      res.status(400).json({ error: 'Save a game URL first.' });
      return;
    }
    await store.setAutomationEnabled(true);
    await store.setPaused(false);
    await engine.resume('Automation resumed by user');
    res.json(buildStatusPayload());
  });

  app.post('/api/automation/restart', requireAccessToken, async (_req, res) => {
    const current = store.getConfig();
    if (!current.gameUrl) {
      res.status(400).json({ error: 'Save a game URL first.' });
      return;
    }
    if (!current.automationEnabled) {
      await store.setAutomationEnabled(true);
    }
    await store.setPaused(false);
    await engine.restart('Manual restart from dashboard');
    res.json(buildStatusPayload());
  });

  app.post('/api/automation/probe', requireAccessToken, async (_req, res) => {
    const current = store.getConfig();
    if (!current.gameUrl) {
      res.status(400).json({ error: 'Save a game URL first.' });
      return;
    }
    const probe = await engine.runImmediateProbeOrCapture();
    res.json({
      probe,
      ...buildStatusPayload(),
    });
  });

  app.get('/api/screenshot', requireAccessToken, (_req, res) => {
    const shot = engine.getScreenshot();
    if (!shot) {
      res.status(404).json({ error: 'No browser screenshot captured yet.' });
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Captured-At', shot.capturedAt);
    res.send(shot.buffer);
  });

  app.get('/api/logs', requireAccessToken, (req, res) => {
    const level = typeof req.query.level === 'string' ? req.query.level : 'all';
    const limitRaw = Number(req.query.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 300) : 200;
    const allLogs = store.getLogs();
    const filtered =
      level === 'info' || level === 'warn' || level === 'error'
        ? allLogs.filter((l) => l.level === level)
        : allLogs;
    res.json({ logs: filtered.slice(-limit).reverse() });
  });

  app.delete('/api/logs', requireAccessToken, (_req, res) => {
    store.clearLogs();
    const entry = store.appendLog({
      level: 'info',
      source: 'system',
      message: 'Activity log buffer cleared by user (saved game config untouched).',
    });
    engine.emit('log', entry);
    res.json({ ok: true });
  });

  app.get('/api/history', requireAccessToken, (_req, res) => {
    res.json({ sessions: store.getSessions() });
  });

  app.get('/api/deployment', requireAccessToken, (_req, res) => {
    res.json({ files: DEPLOYMENT_FILES });
  });

  // Real-time Server-Sent Events stream for live UI updates
  app.get('/api/events', requireAccessToken, (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (eventName: string, data: unknown) => {
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    sendEvent('status', buildStatusPayload());

    const onStatus = () => sendEvent('status', buildStatusPayload());
    const onLog = (entry: unknown) => sendEvent('log', entry);

    engine.on('status', onStatus);
    engine.on('log', onLog);

    const keepAlive = setInterval(() => {
      res.write(': ping\n\n');
    }, 20_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      engine.off('status', onStatus);
      engine.off('log', onLog);
    });
  });

  // Mount Vite middleware in dev, or serve built dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    app.get('*', (_req, res) => {
      res.status(503).send('Production build not found. Run npm run build first.');
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(
      `Ramyam PlayLoop listening on http://${HOST}:${PORT} (mode=${isProd ? 'production' : 'development'}, dataDir=${store.dataDir}, auth=${ACCESS_TOKEN ? 'enabled' : 'disabled'})`
    );
    void engine.startOnBoot();
  });

  const handleSignal = async (signal: string) => {
    console.log(`Received ${signal}; shutting down cleanly without modifying config.json.`);
    await engine.shutdown();
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGINT', () => void handleSignal('SIGINT'));
  process.on('SIGTERM', () => void handleSignal('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
