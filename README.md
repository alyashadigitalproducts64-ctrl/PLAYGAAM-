# Ramyam PlayLoop

Self-hosted 24/7 automated web gaming platform with persistent local file storage (`config.json`, `config.backup.json`, `history.json`), headless Chromium automation via Playwright, and a continuous **30 minutes PLAYING / 30 minutes IDLE** scheduler.

No external database (Supabase, Firebase, MongoDB, PostgreSQL) and no AI API keys are required.

---

## Required vs. Optional Environment Variables

**No environment variables are strictly mandatory to boot.** Every variable has a safe default, and the server starts cleanly without a `.env` file.

| Variable | Status | Default | Recommended for RAMYAM Cloud | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `NODE_ENV` | Optional (Recommended) | `development` | `production` | Serves the compiled React bundle from `dist/` instead of running Vite dev middleware. |
| `HOST` | Optional | `0.0.0.0` | `0.0.0.0` | Network interface to bind inside the container or VM. |
| `PORT` | Optional | `3000` | `3000` (or platform-assigned port) | HTTP port for the dashboard, API, SSE stream, and `/api/health`. |
| `DATA_DIR` | Optional (Recommended) | `./data` | `/app/data` (Docker) or `/var/lib/ramyam-playloop` (PM2/systemd) | Directory storing persistent `config.json`, `config.backup.json`, and `history.json`. Mount a persistent volume here so saved game URLs survive redeployments and restarts. |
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

## Deploying to RAMYAM Cloud

### Option 1: Docker Compose (Recommended)
1. Clone this repository on your RAMYAM Cloud server.
2. Confirm persistent storage path `./data` exists (or point the volume in `docker-compose.yml` to your persistent disk mount).
3. Start the service:
   ```bash
   docker compose up -d --build
   docker compose logs -f
   ```
4. If exposing the port publicly, pass `PLAYLOOP_ACCESS_TOKEN` in your server environment or uncomment the line in `docker-compose.yml`.
5. Recommended resources for 3D/WebGL games: **2 vCPU and 3 GB RAM** (`mem_limit: "3g"` and `init: true` are pre-configured to reap child Chromium processes cleanly).

### Option 2: Direct Dockerfile / GitHub Deploy on RAMYAM Cloud
- Build command / mode: use the included `Dockerfile` (`node:22-bookworm-slim` + exact matching `playwright-core` Chromium binary and OS dependencies).
- Persistent volume mount: mount a persistent disk at **`/app/data`**.
- Health check path: **`/api/health`** (returns HTTP 200 with runtime state, cycle phase, browser status, and RSS RAM).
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

## Persistent Data & Redeployments

- Saved game URL, automation toggle, pause state, and 30m/30m duty-cycle settings are stored atomically in `${DATA_DIR}/config.json` with a mirrored backup at `${DATA_DIR}/config.backup.json`.
- Session history and logs are stored in `${DATA_DIR}/history.json`.
- `data/` is listed in `.gitignore`, so `git pull` updates never overwrite saved configuration.
- On startup, if `config.json` is unreadable, the server automatically restores from `config.backup.json` and resumes the saved game when `automationEnabled` is `true` and `paused` is `false`.

---

## Local Development

```bash
npm install
npm run dev
```

Visit `http://localhost:3000`. The app auto-detects installed system or Playwright Chromium; run `npx playwright-core install chromium` locally if you want full headless gameplay during development.
