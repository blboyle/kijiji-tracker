// Immediate startup log for Render port detection debugging
console.log("[Worker] Starting up...");

import "dotenv/config";
import express from "express";
import cors from "cors";
import * as Sentry from "@sentry/node";
import { initSentry } from "./lib/sentry.js";
import { prisma } from "./lib/db.js";
import { init as initObservability } from "./lib/observability/index.js";

// Initialize observability
const obs = initObservability({
  url: process.env.OBSERVABILITY_URL,
  service: "kijiji-worker",
});
import { scrapeListingsJob } from "./jobs/scrape-listings.js";
import { analyzeTrendsJob } from "./jobs/analyze-trends.js";
import { cleanupJob } from "./jobs/cleanup.js";

// Initialize Sentry for worker service
initSentry();

const app = express();
// Render defaults to PORT=10000
const PORT = process.env.PORT || 10000;

// Graceful shutdown tracking
let isShuttingDown = false;
let activeJobs = 0;

// Export for use in route handlers
export function canAcceptJobs(): boolean {
  return !isShuttingDown;
}

export function trackJobStart(): void {
  activeJobs++;
}

export function trackJobEnd(): void {
  activeJobs--;
}

// Middleware
app.use(cors());
app.use(express.json());
app.use(obs.middleware());

// Disconnect from database after request completes (only if no active jobs)
// This allows Neon to sleep between requests, saving costs
// Prisma will lazy-connect when routes make their first query
app.use((req, res, next) => {
  // Skip health checks - they don't need DB
  if (req.path === "/health") {
    return next();
  }

  res.on("finish", async () => {
    if (activeJobs === 0) {
      await prisma.$disconnect();
      console.log("[Worker] No active jobs, disconnected from database");
    }
  });
  next();
});

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "healthy", service: "kijiji-worker" });
});

// API endpoints for insights
app.get("/api/stats", async (req, res) => {
  try {
    const { city, categoryCode, days = "7" } = req.query;

    const periodStart = new Date();
    periodStart.setDate(periodStart.getDate() - parseInt(days as string, 10));

    const where: Parameters<typeof prisma.categoryStats.findMany>[0]["where"] = {
      periodStart: { gte: periodStart },
    };
    if (city) where.city = city as string;
    if (categoryCode) where.categoryCode = categoryCode as string;

    const stats = await prisma.categoryStats.findMany({
      where,
      orderBy: { periodStart: "desc" },
    });

    res.json({ success: true, data: stats });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to get stats",
    });
  }
});

app.get("/api/fast-sellers", async (req, res) => {
  try {
    const { city, categoryCode, limit = "50" } = req.query;

    const where: Parameters<typeof prisma.kijijiListing.findMany>[0]["where"] = {
      isFastSeller: true,
    };
    if (city) where.city = city as string;
    if (categoryCode) where.categoryCode = categoryCode as string;

    const listings = await prisma.kijijiListing.findMany({
      where,
      orderBy: { goneAt: "desc" },
      take: parseInt(limit as string, 10),
      select: {
        id: true,
        externalId: true,
        city: true,
        url: true,
        title: true,
        currentPrice: true,
        categoryCode: true,
        durationHours: true,
        goneAt: true,
        listedAt: true,
      },
    });

    res.json({ success: true, data: listings });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to get fast sellers",
    });
  }
});

app.get("/api/hot-keywords", async (req, res) => {
  try {
    const { city, minRate = "0.2" } = req.query;

    const where: Parameters<typeof prisma.keywordTrend.findMany>[0]["where"] = {
      fastSellerRate: { gte: parseFloat(minRate as string) },
      totalListings: { gte: 5 },
    };
    if (city) where.city = city as string;

    const keywords = await prisma.keywordTrend.findMany({
      where,
      orderBy: { fastSellerRate: "desc" },
      take: 50,
    });

    res.json({ success: true, data: keywords });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to get keywords",
    });
  }
});

app.get("/api/arbitrage", async (req, res) => {
  try {
    const { minDiff = "15" } = req.query;

    const opportunities = await prisma.crossCityPrice.findMany({
      where: {
        priceDiffPercent: { gte: parseFloat(minDiff as string) },
      },
      orderBy: { priceDiffPercent: "desc" },
      take: 50,
    });

    res.json({ success: true, data: opportunities });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to get arbitrage opportunities",
    });
  }
});

app.get("/api/alerts", async (req, res) => {
  try {
    const { unreadOnly = "true" } = req.query;

    const where: Parameters<typeof prisma.alert.findMany>[0]["where"] = {};
    if (unreadOnly === "true") {
      where.isRead = false;
    }

    const alerts = await prisma.alert.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: 100,
    });

    res.json({ success: true, data: alerts });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to get alerts",
    });
  }
});

app.post("/api/alerts/:id/read", async (req, res) => {
  try {
    await prisma.alert.update({
      where: { id: req.params.id },
      data: { isRead: true },
    });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to mark alert as read",
    });
  }
});

// Jobs
app.use("/jobs/scrape-listings", scrapeListingsJob);
app.use("/jobs/analyze-trends", analyzeTrendsJob);
app.use("/jobs/cleanup", cleanupJob);

// Sentry error handler must be after routes (v8 API)
Sentry.setupExpressErrorHandler(app);

// Final error handler - returns JSON response after Sentry captures the error
app.use(
  (
    err: Error,
    req: express.Request,
    res: express.Response,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    next: express.NextFunction
  ) => {
    console.error("[Worker] Unhandled error:", err.message);
    res.status(500).json({
      error: err.message || "Internal server error",
      success: false,
    });
  }
);

// Graceful shutdown handler
process.on("SIGTERM", () => {
  console.log("[Worker] Received SIGTERM, waiting for jobs to complete...");
  isShuttingDown = true;

  // Set 10 minute timeout as safety valve
  const timeout = setTimeout(() => {
    console.log("[Worker] Timeout reached (10 minutes), forcing shutdown");
    console.log(`[Worker] ${activeJobs} job(s) were still running`);
    process.exit(0);
  }, 600000); // 10 minutes

  // Check for job completion
  const checkInterval = setInterval(() => {
    console.log(`[Worker] Waiting for ${activeJobs} active job(s) to complete...`);
    if (activeJobs === 0) {
      clearTimeout(timeout);
      clearInterval(checkInterval);
      console.log("[Worker] All jobs complete, shutting down gracefully");
      process.exit(0);
    }
  }, 1000); // Check every second
});

// Start server - bind to 0.0.0.0 for Render port detection
app.listen(Number(PORT), "0.0.0.0", () => {
  console.log(`[Worker] Server running on 0.0.0.0:${PORT}`);
  obs.info("Worker started", { port: PORT });
});
