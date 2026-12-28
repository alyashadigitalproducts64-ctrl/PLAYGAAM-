FROM node:22-bookworm-slim

WORKDIR /app

# Install production and build dependencies matching package-lock / package.json
COPY package*.json ./
RUN npm install --no-audit --no-fund

# Install the exact Chromium binary and OS dependencies matching playwright-core
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npx playwright-core install --with-deps chromium \
  && rm -rf /var/lib/apt/lists/*

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
ENV DATA_DIR=/app/data

# Persistent volume keeps config.json, config.backup.json, and history.json safe across redeployments
RUN mkdir -p /app/data
VOLUME ["/app/data"]

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["npm", "start"]
