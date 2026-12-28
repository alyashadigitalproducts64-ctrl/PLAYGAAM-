import type { DeploymentFileInfo } from '../shared/types.ts';

export const DEPLOYMENT_FILES: DeploymentFileInfo[] = [
  {
    id: 'dockerfile',
    filename: 'Dockerfile',
    title: 'Docker Image (Node 22 + Chromium)',
    description:
      'Builds the dashboard and installs the exact Playwright Chromium binary and OS dependencies matching package.json for unattended 24/7 gameplay on RAMYAM Cloud.',
    content: `FROM node:22-bookworm-slim

WORKDIR /app

COPY package*.json ./
RUN npm install --no-audit --no-fund

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npx playwright-core install --with-deps chromium \\
  && rm -rf /var/lib/apt/lists/*

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATA_DIR=/app/data

RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \\
  CMD node -e "const port=process.env.PORT||3000;fetch('http://127.0.0.1:'+port+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["npm", "start"]
`,
  },
  {
    id: 'compose',
    filename: 'docker-compose.yml',
    title: 'Docker Compose (24/7 Restart + Zombie Reaping)',
    description:
      'Uses init: true to reap child Chromium processes, limits memory to 3GB, mounts persistent ./data:/app/data so your saved Game URL never resets, and restarts automatically.',
    content: `services:
  playloop:
    build: .
    container_name: ramyam-playloop
    init: true
    restart: unless-stopped
    shm_size: "1gb"
    mem_limit: "3g"
    ports:
      - "\${PORT:-3000}:\${PORT:-3000}"
    environment:
      - NODE_ENV=production
      - HOST=0.0.0.0
      - PORT=\${PORT:-3000}
      - DATA_DIR=/app/data
      - PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
      # Optional security secret when exposing publicly (generate with: openssl rand -hex 32)
      # - PLAYLOOP_ACCESS_TOKEN=\${PLAYLOOP_ACCESS_TOKEN}
    volumes:
      - ./data:/app/data
    healthcheck:
      test: ["CMD", "node", "-e", "const port=process.env.PORT||3000;fetch('http://127.0.0.1:'+port+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
      interval: 30s
      timeout: 5s
      retries: 3
      start_period: 30s
`,
  },
  {
    id: 'pm2',
    filename: 'ecosystem.config.cjs',
    title: 'PM2 Ecosystem Config',
    description:
      'Runs Ramyam PlayLoop directly on your Linux server with automatic crash recovery and boot persistence via pm2 startup.',
    content: `module.exports = {
  apps: [
    {
      name: 'ramyam-playloop',
      script: 'npm',
      args: 'start',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1500M',
      restart_delay: 5000,
      env: {
        NODE_ENV: 'production',
        HOST: '0.0.0.0',
        PORT: '3000',
        DATA_DIR: '/var/lib/ramyam-playloop',
      },
    },
  ],
};
`,
  },
  {
    id: 'systemd',
    filename: 'ramyam-gaming.service',
    title: 'systemd Unit Service',
    description:
      'Starts the platform automatically whenever your RAMYAM Cloud VM powers on and restarts it if the process exits.',
    content: `[Unit]
Description=Ramyam PlayLoop 24/7 Automated Web Gaming Platform
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/ramyam-playloop
Environment=NODE_ENV=production
Environment=HOST=0.0.0.0
Environment=PORT=3000
Environment=DATA_DIR=/var/lib/ramyam-playloop
ExecStart=/usr/bin/node /opt/ramyam-playloop/server.ts
Restart=always
RestartSec=10
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=multi-user.target
`,
  },
];
