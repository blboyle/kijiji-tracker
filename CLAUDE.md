# Kijiji Tracker

## Overview

Standalone scraper for tracking Kijiji listings to identify:
- Price trends over time
- Fast-sellers (items that sell within 24-48 hours)
- Cross-city arbitrage opportunities
- Hot keywords that predict fast sales

## Tech Stack

| Component | Technology |
|-----------|------------|
| Browser | Playwright (Chromium) |
| Proxy | Evomi Residential |
| Job Queue | Upstash QStash |
| Database | PostgreSQL (Neon) + Prisma |
| Worker | Express.js + Docker |
| Display | Xvfb (headed mode) |
| Errors | Sentry |

## Project Structure

```
kijiji-tracker/
├── prisma/
│   └── schema.prisma           # Database schema (source of truth)
├── services/
│   └── worker/
│       ├── src/
│       │   ├── index.ts        # Express server
│       │   ├── lib/
│       │   │   ├── db.ts       # Prisma client
│       │   │   ├── proxy-browser.ts
│       │   │   ├── qstash.ts
│       │   │   ├── sentry.ts
│       │   │   └── kijiji/
│       │   │       ├── urls.ts
│       │   │       ├── parser.ts
│       │   │       └── categories.ts
│       │   └── jobs/
│       │       ├── scrape-listings.ts
│       │       ├── analyze-trends.ts
│       │       └── cleanup.ts
│       ├── prisma/             # Copy of schema for Docker
│       ├── Dockerfile
│       └── package.json
├── render.yaml
└── .env.example
```

## Prisma Migration Rules

### NEVER use `npx prisma db push`

Always use migrations:
```bash
npm run db:migrate descriptive_name
```

The worker has its own copy of the Prisma schema because Docker can't access files outside its build context. When editing schema:

1. Edit `prisma/schema.prisma`
2. Copy to `services/worker/prisma/schema.prisma`
3. Run migration

## Git Workflow

- Never push directly to main
- Always create feature branches and PRs
- Let the user merge

## Jobs

### scrape-listings (Every 4 hours)
- Scrapes all cities and categories
- Uses incremental scraping (stops when seeing known listings)
- Detects gone listings and flags fast sellers
- Endpoints: `/jobs/scrape-listings/enqueue`, `/jobs/scrape-listings/process`, `/jobs/scrape-listings/test`

### analyze-trends (Daily)
- Calculates category statistics
- Extracts trending keywords
- Calculates cross-city price comparisons
- Generates alerts for notable findings

### cleanup (Weekly)
- Deletes old price history (> 90 days)
- Deletes old gone listings (> 90 days)
- Cleans up old analysis data

## API Endpoints

- `GET /health` - Health check
- `GET /api/stats` - Category statistics
- `GET /api/fast-sellers` - Recent fast-selling items
- `GET /api/hot-keywords` - Keywords with high fast-seller rates
- `GET /api/arbitrage` - Cross-city price opportunities
- `GET /api/alerts` - System alerts

## Development

```bash
# Install dependencies
npm install

# Run worker locally
npm run worker:dev

# Create migration
npm run db:migrate add_new_field

# View database
npm run db:studio
```

## Environment Variables

See `.env.example` for all required variables.
