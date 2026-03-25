/**
 * Scrape Listings Job
 *
 * Scrapes Kijiji listings for tracking prices and detecting fast sellers.
 * Runs every 4 hours to catch items that sell within 24-48 hours.
 */

import { Router } from "express";
import { Page } from "playwright-core";
import { prisma } from "../lib/db.js";
import { canAcceptJobs, trackJobStart, trackJobEnd } from "../index.js";
import { enqueueJob } from "../lib/qstash.js";
import { captureException } from "../lib/sentry.js";
import { createProxySession, isProxyConfigured } from "../lib/proxy-browser.js";
import { buildSearchUrl, CITIES, CITY_KEYS, extractListingId } from "../lib/kijiji/urls.js";
import { parseSearchResults, parseRelativeDate, ParsedListing, parseListingPage } from "../lib/kijiji/parser.js";
import { getAllCategoriesSorted, Category } from "../lib/kijiji/categories.js";

export const scrapeListingsJob = Router();

const LOG_PREFIX = "[ScrapeListings]";

// Simple in-memory lock to prevent concurrent runs
let isRunning = false;

// Stop scraping when we see this many known listings in a row
const STOP_AFTER_KNOWN = 20;

// Max pages to scrape per category/city combo
const MAX_PAGES = 10;

// Delay between requests (ms)
const REQUEST_DELAY = 2000;

async function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ScrapeStats {
  pagesScraped: number;
  listingsFound: number;
  newListings: number;
  updatedListings: number;
  goneListings: number;
}

/**
 * Scrape a single search results page
 */
async function scrapePage(
  page: Page,
  url: string
): Promise<{ html: string; status: number }> {
  console.log(`${LOG_PREFIX} Fetching: ${url}`);
  const startTime = Date.now();

  try {
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 60000,
    });

    // Wait for listings to load (they may be lazy-loaded)
    await delay(2000);

    const status = response?.status() || 0;
    const html = await page.content();

    console.log(`${LOG_PREFIX}   Done in ${Date.now() - startTime}ms (status: ${status})`);
    return { html, status };
  } catch (error) {
    console.error(
      `${LOG_PREFIX}   FAILED after ${Date.now() - startTime}ms:`,
      error instanceof Error ? error.message : error
    );
    throw error;
  }
}

/**
 * Scrape individual listing page for full details
 */
async function scrapeListingDetails(
  page: Page,
  url: string
): Promise<ReturnType<typeof parseListingPage>> {
  try {
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 30000,
    });

    if (!response || response.status() !== 200) {
      console.log(`${LOG_PREFIX}     Listing page returned status ${response?.status()}`);
      return null;
    }

    await delay(1000); // Brief wait for content to load

    const html = await page.content();
    return parseListingPage(html, url);
  } catch (error) {
    console.error(
      `${LOG_PREFIX}     Failed to scrape listing details:`,
      error instanceof Error ? error.message : error
    );
    return null;
  }
}

/**
 * Process a scraped listing - upsert to DB and track price changes
 */
async function processListing(
  page: Page,
  listing: ParsedListing,
  city: string,
  category: Category
): Promise<"new" | "updated" | "unchanged"> {
  // Check if listing exists
  const existing = await prisma.kijijiListing.findUnique({
    where: {
      externalId_city: {
        externalId: listing.externalId,
        city,
      },
    },
    include: {
      priceHistory: {
        orderBy: { seenAt: "desc" },
        take: 1,
      },
    },
  });

  if (!existing) {
    // New listing - fetch full details from individual page
    console.log(`${LOG_PREFIX}     Fetching details for new listing: ${listing.title.substring(0, 50)}...`);

    const details = await scrapeListingDetails(page, listing.url);
    await delay(REQUEST_DELAY); // Rate limit between individual page requests

    // Use details if available, otherwise fall back to search results data
    const listedAt = details?.listedAt || parseRelativeDate(listing.postedDate);
    const sellerName = details?.sellerName || null;
    const fullDescription = details?.description || listing.description;
    const fullLocation = details?.location || listing.location;
    const fullImageUrl = details?.imageUrl || listing.imageUrl;
    const categoryPath = details?.categoryPath || category.path;

    await prisma.kijijiListing.create({
      data: {
        externalId: listing.externalId,
        city,
        url: listing.url,
        title: details?.title || listing.title,
        currentPrice: details?.price !== undefined ? details.price : listing.price,
        categoryCode: category.code,
        categoryPath,
        imageUrl: fullImageUrl,
        sellerName,
        sellerType: details?.sellerType || listing.sellerType,
        description: fullDescription,
        location: fullLocation,
        listedAt,
        priceHistory: {
          create: {
            price: details?.price !== undefined ? details.price : listing.price,
          },
        },
      },
    });
    return "new";
  }

  // Existing listing - update lastSeenAt
  const updates: Parameters<typeof prisma.kijijiListing.update>[0]["data"] = {
    lastSeenAt: new Date(),
    status: "ACTIVE", // Reset status in case it was marked GONE
    goneAt: null,
  };

  // Check for price change
  const lastPrice = existing.priceHistory[0]?.price ?? null;
  const priceChanged = listing.price !== lastPrice;

  if (priceChanged) {
    updates.currentPrice = listing.price;
  }

  // Update the listing
  await prisma.kijijiListing.update({
    where: { id: existing.id },
    data: updates,
  });

  // Record price history if changed
  if (priceChanged) {
    await prisma.listingPriceHistory.create({
      data: {
        listingId: existing.id,
        price: listing.price,
      },
    });
    return "updated";
  }

  return "unchanged";
}

/**
 * Mark listings not seen in this scrape as GONE
 * and flag fast sellers
 */
async function markGoneListings(
  city: string,
  categoryCode: string,
  seenIds: Set<string>,
  scrapeStartTime: Date
): Promise<number> {
  // Find active listings that weren't seen
  const goneListings = await prisma.kijijiListing.findMany({
    where: {
      city,
      categoryCode,
      status: "ACTIVE",
      externalId: {
        notIn: Array.from(seenIds),
      },
      // Only mark gone if we last saw them before this scrape started
      lastSeenAt: {
        lt: scrapeStartTime,
      },
    },
  });

  const now = new Date();
  let count = 0;

  for (const listing of goneListings) {
    // Calculate duration
    const listedAt = listing.listedAt || listing.firstSeenAt;
    const durationHours = Math.round(
      (now.getTime() - listedAt.getTime()) / (1000 * 60 * 60)
    );

    // Flag as fast seller if sold within 48 hours
    const isFastSeller = durationHours <= 48;

    await prisma.kijijiListing.update({
      where: { id: listing.id },
      data: {
        status: "GONE",
        goneAt: now,
        durationHours,
        isFastSeller,
      },
    });

    count++;

    if (isFastSeller) {
      console.log(
        `${LOG_PREFIX}   Fast seller detected: "${listing.title}" (${durationHours}h)`
      );
    }
  }

  return count;
}

/**
 * Scrape listings for a specific city and category
 */
async function scrapeCityCategory(
  page: Page,
  city: string,
  category: Category
): Promise<ScrapeStats> {
  const stats: ScrapeStats = {
    pagesScraped: 0,
    listingsFound: 0,
    newListings: 0,
    updatedListings: 0,
    goneListings: 0,
  };

  const scrapeStartTime = new Date();
  const seenIds = new Set<string>();
  let knownInARow = 0;

  console.log(`${LOG_PREFIX} Scraping ${city} / ${category.name}...`);

  // Create scrape run record
  const scrapeRun = await prisma.scrapeRun.create({
    data: {
      city,
      categoryCode: category.code,
      status: "running",
    },
  });

  try {
    for (let pageNum = 1; pageNum <= MAX_PAGES; pageNum++) {
      const url = buildSearchUrl(city, category.code, category.path, pageNum);

      const { html, status } = await scrapePage(page, url);

      if (status !== 200) {
        console.log(`${LOG_PREFIX}   Page ${pageNum} returned status ${status}, stopping`);
        break;
      }

      const result = parseSearchResults(html);
      stats.pagesScraped++;
      stats.listingsFound += result.listings.length;

      console.log(
        `${LOG_PREFIX}   Page ${pageNum}: ${result.listings.length} listings`
      );

      if (result.listings.length === 0) {
        console.log(`${LOG_PREFIX}   No listings found, stopping`);
        break;
      }

      // Process each listing
      for (const listing of result.listings) {
        seenIds.add(listing.externalId);

        const outcome = await processListing(page, listing, city, category);

        if (outcome === "new") {
          stats.newListings++;
          knownInARow = 0;
        } else if (outcome === "updated") {
          stats.updatedListings++;
          knownInARow = 0;
        } else {
          // unchanged = we already knew about this listing
          knownInARow++;
        }

        // Stop early if we've seen many known listings in a row
        // This means we've caught up to our previous scrape
        if (knownInARow >= STOP_AFTER_KNOWN) {
          console.log(
            `${LOG_PREFIX}   Seen ${knownInARow} known listings in a row, stopping early`
          );
          break;
        }
      }

      if (knownInARow >= STOP_AFTER_KNOWN) {
        break;
      }

      // Check for next page
      if (!result.hasNextPage) {
        console.log(`${LOG_PREFIX}   No more pages`);
        break;
      }

      // Delay between pages
      await delay(REQUEST_DELAY);
    }

    // Mark gone listings
    stats.goneListings = await markGoneListings(
      city,
      category.code,
      seenIds,
      scrapeStartTime
    );

    // Update scrape run record
    await prisma.scrapeRun.update({
      where: { id: scrapeRun.id },
      data: {
        status: "completed",
        completedAt: new Date(),
        ...stats,
      },
    });

    console.log(
      `${LOG_PREFIX}   Complete: ${stats.newListings} new, ${stats.updatedListings} updated, ${stats.goneListings} gone`
    );
  } catch (error) {
    // Update scrape run with error
    await prisma.scrapeRun.update({
      where: { id: scrapeRun.id },
      data: {
        status: "failed",
        completedAt: new Date(),
        errorMessage: error instanceof Error ? error.message : String(error),
        ...stats,
      },
    });
    throw error;
  }

  return stats;
}

/**
 * Enqueue scrape-listings job
 */
scrapeListingsJob.post("/enqueue", async (req, res) => {
  try {
    console.log(`${LOG_PREFIX} Enqueuing scrape-listings job...`);

    const messageId = await enqueueJob("scrape-listings", req.body || {});

    res.json({
      success: true,
      message: "Job enqueued",
      messageId,
    });
  } catch (error) {
    console.error(`${LOG_PREFIX} Failed to enqueue:`, error);
    captureException(error as Error, {
      jobType: "scrape-listings",
      context: "enqueue",
    });
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Failed to enqueue job",
    });
  }
});

/**
 * Process scrape-listings job
 *
 * Scrapes all cities and categories for new/updated listings
 */
scrapeListingsJob.post("/process", async (req, res) => {
  // Check if already running
  if (isRunning) {
    console.log(`${LOG_PREFIX} Job already running, skipping`);
    return res.json({
      success: true,
      message: "Job already running, skipped",
      skipped: true,
    });
  }

  // Check if shutting down
  if (!canAcceptJobs()) {
    return res.status(503).json({
      success: false,
      message: "Worker is shutting down, rejecting new jobs",
    });
  }

  isRunning = true;
  trackJobStart();
  const startTime = Date.now();

  // Allow filtering by city or category from request body
  const { city: targetCity, categoryCode: targetCategory } = req.body || {};

  try {
    console.log(`${LOG_PREFIX} Starting scrape job...`);
    console.log(`${LOG_PREFIX} Proxy configured: ${isProxyConfigured()}`);

    const cities = targetCity ? [targetCity] : CITY_KEYS;
    const categories = targetCategory
      ? getAllCategoriesSorted().filter((c) => c.code === targetCategory)
      : getAllCategoriesSorted();

    console.log(
      `${LOG_PREFIX} Will scrape ${cities.length} cities x ${categories.length} categories`
    );

    const session = await createProxySession();
    const page = await session.context.newPage();

    const totalStats: ScrapeStats = {
      pagesScraped: 0,
      listingsFound: 0,
      newListings: 0,
      updatedListings: 0,
      goneListings: 0,
    };

    const results: Record<string, Record<string, ScrapeStats>> = {};

    try {
      for (const city of cities) {
        results[city] = {};

        for (const category of categories) {
          try {
            const stats = await scrapeCityCategory(page, city, category);

            results[city][category.code] = stats;
            totalStats.pagesScraped += stats.pagesScraped;
            totalStats.listingsFound += stats.listingsFound;
            totalStats.newListings += stats.newListings;
            totalStats.updatedListings += stats.updatedListings;
            totalStats.goneListings += stats.goneListings;

            // Delay between categories
            await delay(REQUEST_DELAY * 2);
          } catch (error) {
            console.error(
              `${LOG_PREFIX} Failed to scrape ${city}/${category.code}:`,
              error
            );
            results[city][category.code] = {
              pagesScraped: 0,
              listingsFound: 0,
              newListings: 0,
              updatedListings: 0,
              goneListings: 0,
            };
          }
        }

        // Delay between cities
        await delay(REQUEST_DELAY * 3);
      }
    } finally {
      await session.close();
    }

    const duration = Date.now() - startTime;
    console.log(`${LOG_PREFIX} Scrape job completed in ${duration}ms`);
    console.log(
      `${LOG_PREFIX}   Total: ${totalStats.newListings} new, ${totalStats.updatedListings} updated, ${totalStats.goneListings} gone`
    );

    res.json({
      success: true,
      message: `Scraped in ${duration}ms`,
      data: {
        duration,
        totals: totalStats,
        results,
      },
    });
  } catch (error) {
    console.error(`${LOG_PREFIX} Job failed:`, error);
    captureException(error as Error, {
      jobType: "scrape-listings",
      context: "process",
    });
    res.status(500).json({
      success: false,
      message: error instanceof Error ? error.message : "Scrape failed",
    });
  } finally {
    isRunning = false;
    trackJobEnd();
  }
});

/**
 * Test endpoint for debugging
 */
scrapeListingsJob.post("/test", async (req, res) => {
  const results: Record<string, unknown> = {};
  const startTime = Date.now();

  console.log(`${LOG_PREFIX} Starting test...`);

  results.environment = {
    NODE_ENV: process.env.NODE_ENV,
    proxyConfigured: isProxyConfigured(),
  };

  let session = null;

  try {
    console.log(`${LOG_PREFIX} Launching browser...`);
    session = await createProxySession();
    results.browserLaunch = { success: true };

    const page = await session.context.newPage();

    // Test a single page
    const testUrl = buildSearchUrl("toronto", "c133", "buy-and-sell/jewelry-watch", 1);
    console.log(`${LOG_PREFIX} Testing URL: ${testUrl}`);

    const { html, status } = await scrapePage(page, testUrl);
    const parseResult = parseSearchResults(html);

    results.testScrape = {
      url: testUrl,
      status,
      listingsFound: parseResult.listings.length,
      hasNextPage: parseResult.hasNextPage,
      sampleListing: parseResult.listings[0] || null,
    };

    results.totalDurationMs = Date.now() - startTime;
  } catch (error) {
    results.error = error instanceof Error ? error.message : String(error);
  } finally {
    if (session) {
      await session.close();
    }
  }

  console.log(`${LOG_PREFIX} Test results:`, JSON.stringify(results, null, 2));
  res.json(results);
});
