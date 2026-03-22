/**
 * Analyze Trends Job
 *
 * Daily analysis job that:
 * 1. Calculates category statistics
 * 2. Extracts trending keywords from fast sellers
 * 3. Calculates cross-city price comparisons
 * 4. Generates alerts for notable findings
 */

import { Router } from "express";
import { prisma } from "../lib/db.js";
import { canAcceptJobs, trackJobStart, trackJobEnd } from "../index.js";
import { enqueueJob } from "../lib/qstash.js";
import { captureException } from "../lib/sentry.js";
import { CITY_KEYS } from "../lib/kijiji/urls.js";
import { CATEGORIES } from "../lib/kijiji/categories.js";

export const analyzeTrendsJob = Router();

const LOG_PREFIX = "[AnalyzeTrends]";

// Simple in-memory lock
let isRunning = false;

// Analysis period (last 7 days)
const ANALYSIS_DAYS = 7;

// Minimum fast-seller rate to flag as "hot" keyword
const HOT_KEYWORD_THRESHOLD = 0.3; // 30%

// Common words to filter out from keyword extraction
const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for",
  "of", "with", "by", "from", "is", "it", "as", "be", "was", "are",
  "been", "being", "have", "has", "had", "do", "does", "did", "will",
  "would", "could", "should", "may", "might", "must", "shall", "can",
  "new", "used", "like", "good", "great", "best", "sale", "selling",
  "obo", "firm", "price", "asking", "offer", "offers", "pickup", "only",
  "please", "contact", "call", "text", "email", "available", "condition",
]);

/**
 * Extract keywords from a title
 */
function extractKeywords(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));
}

/**
 * Calculate median from array of numbers
 */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * Calculate category statistics for a city
 */
async function calculateCategoryStats(
  city: string,
  categoryCode: string,
  periodStart: Date,
  periodEnd: Date
): Promise<void> {
  console.log(`${LOG_PREFIX} Calculating stats for ${city}/${categoryCode}...`);

  // Get all listings in period
  const listings = await prisma.kijijiListing.findMany({
    where: {
      city,
      categoryCode,
      firstSeenAt: {
        gte: periodStart,
        lte: periodEnd,
      },
    },
    select: {
      id: true,
      currentPrice: true,
      status: true,
      isFastSeller: true,
      durationHours: true,
    },
  });

  if (listings.length === 0) {
    console.log(`${LOG_PREFIX}   No listings found`);
    return;
  }

  // Calculate metrics
  const prices = listings
    .map((l) => l.currentPrice)
    .filter((p): p is number => p !== null && p > 0);

  const activeListings = listings.filter((l) => l.status === "ACTIVE").length;
  const goneListings = listings.filter((l) => l.status === "GONE").length;
  const fastSellers = listings.filter((l) => l.isFastSeller);
  const fastSellerCount = fastSellers.length;
  const fastSellerRate = goneListings > 0 ? fastSellerCount / goneListings : null;

  const durationsHours = fastSellers
    .map((l) => l.durationHours)
    .filter((d): d is number => d !== null);
  const avgHoursToSell =
    durationsHours.length > 0
      ? durationsHours.reduce((a, b) => a + b, 0) / durationsHours.length
      : null;

  // Upsert stats
  await prisma.categoryStats.upsert({
    where: {
      city_categoryCode_periodStart: {
        city,
        categoryCode,
        periodStart,
      },
    },
    update: {
      periodEnd,
      totalListings: listings.length,
      activeListings,
      newListings: listings.length, // All listings in period are "new" for that period
      goneListings,
      avgPrice: prices.length > 0 ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null,
      medianPrice: median(prices),
      minPrice: prices.length > 0 ? Math.min(...prices) : null,
      maxPrice: prices.length > 0 ? Math.max(...prices) : null,
      fastSellerCount,
      fastSellerRate,
      avgHoursToSell,
    },
    create: {
      city,
      categoryCode,
      periodStart,
      periodEnd,
      totalListings: listings.length,
      activeListings,
      newListings: listings.length,
      goneListings,
      avgPrice: prices.length > 0 ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length) : null,
      medianPrice: median(prices),
      minPrice: prices.length > 0 ? Math.min(...prices) : null,
      maxPrice: prices.length > 0 ? Math.max(...prices) : null,
      fastSellerCount,
      fastSellerRate,
      avgHoursToSell,
    },
  });

  console.log(
    `${LOG_PREFIX}   Stats: ${listings.length} total, ${fastSellerCount} fast (${((fastSellerRate || 0) * 100).toFixed(1)}%)`
  );
}

/**
 * Extract and analyze keywords from fast sellers
 */
async function analyzeKeywords(
  city: string,
  categoryCode: string | null,
  periodStart: Date,
  periodEnd: Date
): Promise<void> {
  console.log(`${LOG_PREFIX} Analyzing keywords for ${city}/${categoryCode || "all"}...`);

  // Get fast sellers
  const where: Parameters<typeof prisma.kijijiListing.findMany>[0]["where"] = {
    city,
    isFastSeller: true,
    goneAt: {
      gte: periodStart,
      lte: periodEnd,
    },
  };
  if (categoryCode) {
    where.categoryCode = categoryCode;
  }

  const fastSellers = await prisma.kijijiListing.findMany({
    where,
    select: {
      title: true,
      currentPrice: true,
    },
  });

  // Get all listings for comparison
  const allWhere = { ...where };
  delete allWhere.isFastSeller;
  const allListings = await prisma.kijijiListing.findMany({
    where: allWhere,
    select: {
      title: true,
      currentPrice: true,
    },
  });

  // Count keyword occurrences
  const fastSellerKeywords = new Map<string, { count: number; prices: number[] }>();
  const allKeywords = new Map<string, { count: number; prices: number[] }>();

  for (const listing of fastSellers) {
    const keywords = extractKeywords(listing.title);
    for (const keyword of keywords) {
      const entry = fastSellerKeywords.get(keyword) || { count: 0, prices: [] };
      entry.count++;
      if (listing.currentPrice) entry.prices.push(listing.currentPrice);
      fastSellerKeywords.set(keyword, entry);
    }
  }

  for (const listing of allListings) {
    const keywords = extractKeywords(listing.title);
    for (const keyword of keywords) {
      const entry = allKeywords.get(keyword) || { count: 0, prices: [] };
      entry.count++;
      if (listing.currentPrice) entry.prices.push(listing.currentPrice);
      allKeywords.set(keyword, entry);
    }
  }

  // Calculate fast-seller rate for each keyword
  const keywordStats: Array<{
    keyword: string;
    totalCount: number;
    fastSellerCount: number;
    fastSellerRate: number;
    avgPrice: number | null;
  }> = [];

  for (const [keyword, allData] of allKeywords) {
    const fastData = fastSellerKeywords.get(keyword);
    if (!fastData || allData.count < 5) continue; // Need minimum sample size

    const rate = fastData.count / allData.count;
    const avgPrice =
      allData.prices.length > 0
        ? Math.round(allData.prices.reduce((a, b) => a + b, 0) / allData.prices.length)
        : null;

    keywordStats.push({
      keyword,
      totalCount: allData.count,
      fastSellerCount: fastData.count,
      fastSellerRate: rate,
      avgPrice,
    });
  }

  // Sort by fast-seller rate
  keywordStats.sort((a, b) => b.fastSellerRate - a.fastSellerRate);

  // Save top keywords
  const topKeywords = keywordStats.slice(0, 50);
  console.log(`${LOG_PREFIX}   Found ${topKeywords.length} significant keywords`);

  for (const stat of topKeywords) {
    await prisma.keywordTrend.upsert({
      where: {
        keyword_city_categoryCode_periodStart: {
          keyword: stat.keyword,
          city,
          categoryCode: categoryCode || "",
          periodStart,
        },
      },
      update: {
        periodEnd,
        totalListings: stat.totalCount,
        fastSellerCount: stat.fastSellerCount,
        fastSellerRate: stat.fastSellerRate,
        avgPrice: stat.avgPrice,
      },
      create: {
        keyword: stat.keyword,
        city,
        categoryCode: categoryCode || "",
        periodStart,
        periodEnd,
        totalListings: stat.totalCount,
        fastSellerCount: stat.fastSellerCount,
        fastSellerRate: stat.fastSellerRate,
        avgPrice: stat.avgPrice,
      },
    });

    // Create alert for hot keywords
    if (stat.fastSellerRate >= HOT_KEYWORD_THRESHOLD && stat.totalCount >= 10) {
      await prisma.alert.create({
        data: {
          type: "HOT_KEYWORD",
          city,
          categoryCode,
          title: `Hot keyword: "${stat.keyword}"`,
          message: `"${stat.keyword}" has a ${(stat.fastSellerRate * 100).toFixed(0)}% fast-seller rate (${stat.fastSellerCount}/${stat.totalCount} sold within 48h)`,
          metadata: stat,
        },
      });
    }
  }
}

/**
 * Calculate cross-city price comparison for common search terms
 */
async function calculateCrossCityPrices(
  periodStart: Date,
  periodEnd: Date
): Promise<void> {
  console.log(`${LOG_PREFIX} Calculating cross-city prices...`);

  // Get top keywords that appear in multiple cities
  const keywords = await prisma.keywordTrend.findMany({
    where: {
      periodStart,
      totalListings: { gte: 5 },
    },
    select: {
      keyword: true,
      city: true,
      categoryCode: true,
      avgPrice: true,
      totalListings: true,
    },
  });

  // Group by keyword
  const byKeyword = new Map<string, Map<string, { avgPrice: number; count: number }>>();

  for (const kw of keywords) {
    if (!kw.avgPrice) continue;

    const cityData = byKeyword.get(kw.keyword) || new Map();
    cityData.set(kw.city, {
      avgPrice: kw.avgPrice,
      count: kw.totalListings,
    });
    byKeyword.set(kw.keyword, cityData);
  }

  // Find keywords with significant price differences
  for (const [keyword, cities] of byKeyword) {
    if (cities.size < 2) continue;

    const prices = Array.from(cities.entries())
      .filter(([_, data]) => data.avgPrice > 0)
      .map(([city, data]) => ({ city, ...data }));

    if (prices.length < 2) continue;

    prices.sort((a, b) => a.avgPrice - b.avgPrice);

    const cheapest = prices[0];
    const mostExpensive = prices[prices.length - 1];
    const priceDiff = mostExpensive.avgPrice - cheapest.avgPrice;
    const priceDiffPercent = (priceDiff / cheapest.avgPrice) * 100;

    // Only track if >15% price difference
    if (priceDiffPercent < 15) continue;

    // Build city-specific prices
    const cityPrices: Record<string, number | null> = {};
    const cityCounts: Record<string, number | null> = {};
    for (const city of CITY_KEYS) {
      const data = cities.get(city);
      cityPrices[`${city}AvgPrice`] = data?.avgPrice || null;
      cityCounts[`${city}Count`] = data?.count || null;
    }

    await prisma.crossCityPrice.upsert({
      where: {
        searchQuery_categoryCode_periodStart: {
          searchQuery: keyword,
          categoryCode: "",
          periodStart,
        },
      },
      update: {
        periodEnd,
        torontoAvgPrice: cities.get("toronto")?.avgPrice || null,
        torontoCount: cities.get("toronto")?.count || null,
        vancouverAvgPrice: cities.get("vancouver")?.avgPrice || null,
        vancouverCount: cities.get("vancouver")?.count || null,
        montrealAvgPrice: cities.get("montreal")?.avgPrice || null,
        montrealCount: cities.get("montreal")?.count || null,
        calgaryAvgPrice: cities.get("calgary")?.avgPrice || null,
        calgaryCount: cities.get("calgary")?.count || null,
        ottawaAvgPrice: cities.get("ottawa")?.avgPrice || null,
        ottawaCount: cities.get("ottawa")?.count || null,
        priceDiffPercent,
        cheapestCity: cheapest.city,
        mostExpensiveCity: mostExpensive.city,
      },
      create: {
        searchQuery: keyword,
        categoryCode: "",
        periodStart,
        periodEnd,
        torontoAvgPrice: cities.get("toronto")?.avgPrice || null,
        torontoCount: cities.get("toronto")?.count || null,
        vancouverAvgPrice: cities.get("vancouver")?.avgPrice || null,
        vancouverCount: cities.get("vancouver")?.count || null,
        montrealAvgPrice: cities.get("montreal")?.avgPrice || null,
        montrealCount: cities.get("montreal")?.count || null,
        calgaryAvgPrice: cities.get("calgary")?.avgPrice || null,
        calgaryCount: cities.get("calgary")?.count || null,
        ottawaAvgPrice: cities.get("ottawa")?.avgPrice || null,
        ottawaCount: cities.get("ottawa")?.count || null,
        priceDiffPercent,
        cheapestCity: cheapest.city,
        mostExpensiveCity: mostExpensive.city,
      },
    });

    // Create arbitrage alert for significant differences (>25%)
    if (priceDiffPercent >= 25) {
      await prisma.alert.create({
        data: {
          type: "ARBITRAGE",
          title: `Arbitrage: "${keyword}"`,
          message: `"${keyword}" is ${priceDiffPercent.toFixed(0)}% cheaper in ${cheapest.city} ($${(cheapest.avgPrice / 100).toFixed(0)}) vs ${mostExpensive.city} ($${(mostExpensive.avgPrice / 100).toFixed(0)})`,
          metadata: {
            keyword,
            cheapest: { city: cheapest.city, avgPrice: cheapest.avgPrice },
            mostExpensive: { city: mostExpensive.city, avgPrice: mostExpensive.avgPrice },
            priceDiffPercent,
          },
        },
      });
    }
  }
}

/**
 * Enqueue analyze-trends job
 */
analyzeTrendsJob.post("/enqueue", async (req, res) => {
  try {
    console.log(`${LOG_PREFIX} Enqueuing analyze-trends job...`);
    const messageId = await enqueueJob("analyze-trends", req.body || {});
    res.json({ success: true, message: "Job enqueued", messageId });
  } catch (error) {
    console.error(`${LOG_PREFIX} Failed to enqueue:`, error);
    captureException(error as Error, { jobType: "analyze-trends", context: "enqueue" });
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to enqueue job",
    });
  }
});

/**
 * Process analyze-trends job
 */
analyzeTrendsJob.post("/process", async (req, res) => {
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
    console.log(`${LOG_PREFIX} Starting analysis...`);

    const periodEnd = new Date();
    const periodStart = new Date();
    periodStart.setDate(periodStart.getDate() - ANALYSIS_DAYS);

    // Calculate category stats for all city/category combos
    for (const city of CITY_KEYS) {
      for (const category of CATEGORIES) {
        await calculateCategoryStats(city, category.code, periodStart, periodEnd);
      }
    }

    // Analyze keywords per city
    for (const city of CITY_KEYS) {
      await analyzeKeywords(city, null, periodStart, periodEnd);
    }

    // Calculate cross-city prices
    await calculateCrossCityPrices(periodStart, periodEnd);

    const duration = Date.now() - startTime;
    console.log(`${LOG_PREFIX} Analysis completed in ${duration}ms`);

    res.json({
      success: true,
      message: `Analysis completed in ${duration}ms`,
      data: { duration, periodStart, periodEnd },
    });
  } catch (error) {
    console.error(`${LOG_PREFIX} Analysis failed:`, error);
    captureException(error as Error, { jobType: "analyze-trends", context: "process" });
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Analysis failed",
    });
  } finally {
    isRunning = false;
    trackJobEnd();
  }
});
