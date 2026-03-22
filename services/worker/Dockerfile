FROM node:20-slim

# Install xvfb and Chromium dependencies
RUN apt-get update && apt-get install -y \
    xvfb \
    xauth \
    libnss3 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxrandr2 \
    libgbm1 \
    libasound2 \
    libpango-1.0-0 \
    libcairo2 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy package files and prisma schema
COPY package*.json ./
COPY prisma ./prisma

# Install dependencies (runs postinstall which generates prisma client)
RUN npm ci

# Reinstall esbuild for Linux platform
RUN node node_modules/esbuild/install.js

# Install Playwright Chromium
RUN npx playwright install chromium

# Copy source
COPY . .

# Build
RUN npm run build

# Expose port (Render defaults to 10000)
EXPOSE 10000

# Start Xvfb in background, then run node (xvfb-run breaks Render port detection)
CMD ["sh", "-c", "Xvfb :99 -screen 0 1920x1080x24 & export DISPLAY=:99 && node dist/index.js"]
