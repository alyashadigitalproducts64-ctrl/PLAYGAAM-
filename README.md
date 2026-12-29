# Ramyam PlayLoop

Self-hosted 24/7 automated **multi-game** web gaming platform with persistent local JSON storage (`config.json`, `config.backup.json`, `history.json`), modular game adapters, headless Chromium automation via Playwright, and a continuous **30 minutes PLAYING / 30 minutes IDLE** round-robin scheduler.

No external database (Supabase, Firebase, MongoDB, PostgreSQL) and no AI API keys are required.

---

## Key Capabilities

- **Multi-Game Library**: Save, edit, delete, enable/disable, and manually launch (`Play Now`) multiple web game URLs with duplicate canonical URL prevention.
- **Zero-Loss Automatic Migration**: Existing single-game v1/v2 `config.json` files automatically migrate to the v3 `games[]` schema on startup without deleting or resetting saved URLs.
- **Modular Game Adapters**:
  - `playgama` — targets Playgama game pages and largest visible HTML5 `<canvas>`
  - `html5-canvas` — generic HTML5 canvas/WebGL game pages
  - `generic-web` — detects interactive canvas elements; marks pages without playable canvases as `incompatible` instead of faking gameplay
- **Honest Safety Boundaries**: Never bypasses CAPTCHA, anti-bot walls, or login gates. Clear compatibility errors are recorded per game and the scheduler rotates to the next enabled game when available.
- **Round-Robin 24/7 Scheduler**: Runs exactly **30 minutes PLAYING / 30 minutes IDLE** by default, playing one game at a time with Chromium closed during every IDLE window to free memory.

---

## Required vs. Optional Environment Variables

**No environment variables are strictly mandatory to boot.** Every variable has a safe default, and the server starts cleanly without a `.env` file.

| Variable | Status | Default | Recommended for RAMYAM Cloud | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | Optional (Recommended) | `development` | `production` | Serves the compiled React bundle from `dist/` instead of running Vite dev middleware. |
| `HOST` | Optional | `0.0.0.0` | `0.0.0.0` | Network interface to bind inside the container or VM. |
| `PORT` | Optional | `3000` | `3000` (or platform-assigned port) | HTTP port for the dashboard, API, SSE stream, and `/api/health`. |
| `DATA_DIR` | Optional (Recommended) | `./data` | `/app/data` (Docker) or `/var/lib/ramyam-playloop` (PM2/systemd) | Directory storing persistent `config.json`, `config.backup.json`, and `history.json`. Mount a persistent volume here so saved games survive redeployments and restarts. |
| `PLAYWRIGHT_BROWSERS_PATH` | Optional | Auto-scanned | `/ms-playwright` | Directory containing Playwright Chromium binaries. Already set in `Dockerfile` and `docker-compose.yml`. |
| `CHROME_PATH` | Optional | Auto-detected | Unset | Explicit path to a custom Chromium/Chrome executable if auto-detection fails. |
| `PLAYLOOP_ACCESS_TOKEN` | Optional Secret (Strongly Recommended if public) | Unset (open access) | Random 64-char hex string | Protects dashboard data and mutating `/api/*` endpoints with Bearer token auth. `/api/health` remains public for container healthchecks. |

### Generating `PLAYLOOP_ACCESS_TOKEN`
Never hardcode a password or commit a token to Git. Generate one on your machine or RAMYAM Cloud shell and add it only in the RAMYAM Cloud **Secrets / Environment Variables** panel:

```bash
openssl rand -hex 32
```

When `PLAYLOOP_ACCESS_TOKEN` is unset, the dashboard opens directly (best for private VPC/VPN/Tailscale deployments). When set, the dashboard prompts for the token and keeps it only in browser memory.

---

## Persistent Multi-Game Storage (`config.json` v3)

All data is stored atomically under `${DATA_DIR}`:

- `config.json` — saved games, active/last-played IDs, automation flags, and scheduler settings (`0600` permissions)
- `config.backup.json` — automatic mirrored backup restored on startup if `config.json` is unreadable
- `history.json` — session history (with game name and adapter) and activity logs

Example v3 structure:

```json
{
  "version": 3,
  "games": [
    {
      "id": "game_...",
      "name": "Example Game",
      "url": "https://playgama.com/sandbox/game/...",
      "canonicalUrl": "https://playgama.com/sandbox/game/...",
      "platform": "Playgama",
      "adapter": "playgama",
      "enabled": true,
      "strategyOverride": null,
      "status": "idle",
      "totalSessions": 0,
      "completedSessions": 0,
      "totalPlayDurationMs": 0,
      "lastPlayedAt": null,
      "lastVerifiedAt": null,
      "lastGameplayVerified": false,
      "lastError": null,
      "addedAt": "2026-12-28T00:00:00.000Z",
      "updatedAt": "2026-12-28T00:00:00.000Z"
    }
  ],
  "activeGameId": null,
  "lastPlayedGameId": null,
  "automationEnabled": true,
  "paused": false,
  "settings": {
    "cycleEnabled": true,
    "playDurationMinutes": 30,
    "idleDurationMinutes": 30
  }
}
```

`data/` is listed in `.gitignore`, so `git pull` updates never overwrite saved games.

---

## Deploying to RAMYAM Cloud

Root `package.json` is validated strict JSON configured for Node `>=22.0.0` (`"main": "server.ts"`, `"build": "vite build"`, `"start": "node server.ts"`).

### Option 1: Docker Compose (Recommended)
1. Push the repository to GitHub and clone it on your RAMYAM Cloud server.
2. Confirm persistent storage path `./data` exists (or point the volume in `docker-compose.yml` to your persistent disk mount).
3. Start the service:
   ```bash
   docker compose up -d --build
   docker compose logs -f
   ```
4. If exposing the port publicly, pass `PLAYLOOP_ACCESS_TOKEN` in your server environment or uncomment the line in `docker-compose.yml`.
5. Recommended resources for 3D/WebGL games: **2 vCPU and 3 GB RAM** (`mem_limit: "3g"`, `shm_size: "1gb"`, and `init: true` are pre-configured to reap child Chromium processes cleanly).

### Option 2: Direct Dockerfile / GitHub Deploy on RAMYAM Cloud
- Build command / mode: use the included `Dockerfile` (`node:22-bookworm-slim` + exact matching `playwright-core` Chromium binary and OS dependencies).
- Persistent volume mount: mount a persistent disk at **`/app/data`**.
- Health check path: **`/api/health`** (returns HTTP 200 with runtime state, cycle phase, game counts, active game, browser status, and RSS RAM).
- Recommended environment variables in RAMYAM Cloud UI:
  - `NODE_ENV=production`
  - `HOST=0.0.0.0`
  - `PORT=3000` (match your service port if overridden)
  - `DATA_DIR=/app/data`
  - `PLAYWRIGHT_BROWSERS_PATH=/ms-playwright`
  - `PLAYLOOP_ACCESS_TOKEN=<generated with openssl rand -hex 32>` (optional secret)

### Option 3: Bare-Metal Linux with PM2
```bash
npm install
npm run build
npx playwright-core install --with-deps chromium
sudo mkdir -p /var/lib/ramyam-playloop && sudo chown "$USER":"$USER" /var/lib/ramyam-playloop
npx pm2 start ecosystem.config.cjs
npx pm2 save && npx pm2 startup
```

### Option 4: Bare-Metal Linux with systemd
```bash
sudo mkdir -p /var/lib/ramyam-playloop && sudo chown www-data:www-data /var/lib/ramyam-playloop
sudo cp ramyam-gaming.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now ramyam-gaming
```

---

## Local Development

```bash
npm install
npm run dev
```

Visit `http://localhost:3000`. The app auto-detects installed system or Playwright Chromium; run `npx playwright-core install chromium` locally if you want full headless gameplay during development.

Validate root `package.json`, types, and production build:

```bash
node -e "JSON.parse(require('fs').readFileSync('package.json','utf8'))"
npm run lint
npm run build
```
