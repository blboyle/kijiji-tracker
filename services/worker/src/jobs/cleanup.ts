/**
 * Cleanup Job
 *
 * Periodic cleanup of old data to manage database size.
 * - Deletes old price history (> 90 days)
 * - Deletes old gone listings (> 90 days)
 * - Deletes old scrape runs (> 30 days)
 * - Deletes old alerts (> 30 days)
 * - Deletes old analysis data (> 90 days)
 */

import { Router } from "express";
import { prisma } from "../lib/db.js";
import { canAcceptJobs, trackJobStart, trackJobEnd } from "../index.js";
import { enqueueJob } from "../lib/qstash.js";
import { captureException } from "../lib/sentry.js";

export const cleanupJob = Router();

const LOG_PREFIX = "[Cleanup]";

// Simple in-memory lock
let isRunning = false;

// Retention periods (days)
const PRICE_HISTORY_RETENTION = 90;
const GONE_LISTINGS_RETENTION = 90;
const SCRAPE_RUNS_RETENTION = 30;
const ALERTS_RETENTION = 30;
const ANALYSIS_DATA_RETENTION = 90;

/**
 * Calculate date N days ago
 */
function daysAgo(days: number): Date {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date;
}

interface CleanupStats {
  priceHistory: number;
  goneListings: number;
  scrapeRuns: number;
  alerts: number;
  categoryStats: number;
  keywordTrends: number;
  crossCityPrices: number;
}

/**
 * Run all cleanup tasks
 */
async function runCleanup(): Promise<CleanupStats> {
  const stats: CleanupStats = {
    priceHistory: 0,
    goneListings: 0,
    scrapeRuns: 0,
    alerts: 0,
    categoryStats: 0,
    keywordTrends: 0,
    crossCityPrices: 0,
  };

  // 1. Delete old price history
  console.log(`${LOG_PREFIX} Cleaning price history older than ${PRICE_HISTORY_RETENTION} days...`);
  const priceHistoryResult = await prisma.listingPriceHistory.deleteMany({
    where: {
      seenAt: { lt: daysAgo(PRICE_HISTORY_RETENTION) },
    },
  });
  stats.priceHistory = priceHistoryResult.count;
  console.log(`${LOG_PREFIX}   Deleted ${stats.priceHistory} price history records`);

  // 2. Delete old gone listings (but keep fast sellers longer)
  console.log(`${LOG_PREFIX} Cleaning gone listings older than ${GONE_LISTINGS_RETENTION} days...`);
  const goneListingsResult = await prisma.kijijiListing.deleteMany({
    where: {
      status: "GONE",
      goneAt: { lt: daysAgo(GONE_LISTINGS_RETENTION) },
      // Keep fast sellers a bit longer for analysis
      OR: [
        { isFastSeller: false },
        {
          isFastSeller: true,
          goneAt: { lt: daysAgo(GONE_LISTINGS_RETENTION + 30) },
        },
      ],
    },
  });
  stats.goneListings = goneListingsResult.count;
  console.log(`${LOG_PREFIX}   Deleted ${stats.goneListings} gone listings`);

  // 3. Delete old scrape runs
  console.log(`${LOG_PREFIX} Cleaning scrape runs older than ${SCRAPE_RUNS_RETENTION} days...`);
  const scrapeRunsResult = await prisma.scrapeRun.deleteMany({
    where: {
      startedAt: { lt: daysAgo(SCRAPE_RUNS_RETENTION) },
    },
  });
  stats.scrapeRuns = scrapeRunsResult.count;
  console.log(`${LOG_PREFIX}   Deleted ${stats.scrapeRuns} scrape runs`);

  // 4. Delete old alerts (read ones only, keep unread)
  console.log(`${LOG_PREFIX} Cleaning old read alerts...`);
  const alertsResult = await prisma.alert.deleteMany({
    where: {
      isRead: true,
      createdAt: { lt: daysAgo(ALERTS_RETENTION) },
    },
  });
  stats.alerts = alertsResult.count;
  console.log(`${LOG_PREFIX}   Deleted ${stats.alerts} read alerts`);

  // 5. Delete old category stats
  console.log(`${LOG_PREFIX} Cleaning old category stats...`);
  const categoryStatsResult = await prisma.categoryStats.deleteMany({
    where: {
      periodStart: { lt: daysAgo(ANALYSIS_DATA_RETENTION) },
    },
  });
  stats.categoryStats = categoryStatsResult.count;
  console.log(`${LOG_PREFIX}   Deleted ${stats.categoryStats} category stats`);

  // 6. Delete old keyword trends
  console.log(`${LOG_PREFIX} Cleaning old keyword trends...`);
  const keywordTrendsResult = await prisma.keywordTrend.deleteMany({
    where: {
      periodStart: { lt: daysAgo(ANALYSIS_DATA_RETENTION) },
    },
  });
  stats.keywordTrends = keywordTrendsResult.count;
  console.log(`${LOG_PREFIX}   Deleted ${stats.keywordTrends} keyword trends`);

  // 7. Delete old cross-city prices
  console.log(`${LOG_PREFIX} Cleaning old cross-city prices...`);
  const crossCityResult = await prisma.crossCityPrice.deleteMany({
    where: {
      periodStart: { lt: daysAgo(ANALYSIS_DATA_RETENTION) },
    },
  });
  stats.crossCityPrices = crossCityResult.count;
  console.log(`${LOG_PREFIX}   Deleted ${stats.crossCityPrices} cross-city price records`);

  return stats;
}

/**
 * Enqueue cleanup job
 */
cleanupJob.post("/enqueue", async (req, res) => {
  try {
    console.log(`${LOG_PREFIX} Enqueuing cleanup job...`);
    const messageId = await enqueueJob("cleanup", req.body || {});
    res.json({ success: true, message: "Job enqueued", messageId });
  } catch (error) {
    console.error(`${LOG_PREFIX} Failed to enqueue:`, error);
    captureException(error as Error, { jobType: "cleanup", context: "enqueue" });
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to enqueue job",
    });
  }
});

/**
 * Process cleanup job
 */
cleanupJob.post("/process", async (req, res) => {
  if (isRunning) {
    return res.json({ success: true, message: "Job already running", skipped: true });
  }

  if (!canAcceptJobs()) {
    return res.status(503).json({
      success: false,
      message: "Worker is shutting down",
    });
  }

  isRunning = true;
  trackJobStart();
  const startTime = Date.now();

  try {
    console.log(`${LOG_PREFIX} Starting cleanup...`);

    const stats = await runCleanup();
    const totalDeleted = Object.values(stats).reduce((a, b) => a + b, 0);

    const duration = Date.now() - startTime;
    console.log(`${LOG_PREFIX} Cleanup completed in ${duration}ms, deleted ${totalDeleted} records`);

    res.json({
      success: true,
      message: `Cleanup completed in ${duration}ms`,
      data: {
        duration,
        totalDeleted,
        stats,
      },
    });
  } catch (error) {
    console.error(`${LOG_PREFIX} Cleanup failed:`, error);
    captureException(error as Error, { jobType: "cleanup", context: "process" });
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Cleanup failed",
    });
  } finally {
    isRunning = false;
    trackJobEnd();
  }
});
