/**
 * Kijiji HTML Parser
 *
 * Extracts listing data from Kijiji search results pages.
 * Uses Cheerio for HTML parsing.
 */

import * as cheerio from "cheerio";
import { extractListingId } from "./urls.js";

const LOG_PREFIX = "[KijijiParser]";

export interface ParsedListing {
  externalId: string;
  url: string;
  title: string;
  price: number | null; // Cents, null = "Please Contact"
  imageUrl: string | null;
  location: string | null;
  postedDate: string | null; // Relative like "2 hours ago" or date string
  sellerType: string | null; // "owner" or "dealer"
  description: string | null; // Truncated from preview
}

export interface ParseResult {
  listings: ParsedListing[];
  hasNextPage: boolean;
  totalResults: number | null;
}

/**
 * Parse price string to cents
 *
 * @example
 * parsePrice("$1,234.56") // Returns 123456
 * parsePrice("Please Contact") // Returns null
 * parsePrice("Free") // Returns 0
 */
export function parsePrice(priceStr: string | undefined): number | null {
  if (!priceStr) return null;

  const cleaned = priceStr.trim().toLowerCase();

  // Handle "Please Contact" or similar
  if (cleaned.includes("contact") || cleaned.includes("swap") || cleaned.includes("trade")) {
    return null;
  }

  // Handle "Free"
  if (cleaned === "free") {
    return 0;
  }

  // Extract numeric value
  // Remove currency symbol, commas, and whitespace
  const numericStr = cleaned.replace(/[^0-9.]/g, "");
  if (!numericStr) return null;

  const dollars = parseFloat(numericStr);
  if (isNaN(dollars)) return null;

  // Convert to cents
  return Math.round(dollars * 100);
}

/**
 * Parse Kijiji search results page HTML
 *
 * Note: Kijiji's HTML structure may change. This parser targets the 2024/2025
 * structure with data attributes and semantic classes.
 */
export function parseSearchResults(html: string): ParseResult {
  const $ = cheerio.load(html);
  const listings: ParsedListing[] = [];

  // Kijiji uses different selectors depending on version
  // Try multiple approaches to find listing cards

  // Approach 1: Data attribute selector (newer)
  let listingElements = $('[data-testid="listing-card"]');

  // Approach 2: Class-based selector (common)
  if (listingElements.length === 0) {
    listingElements = $(".search-item, .regular-ad, [data-listing-id]");
  }

  // Approach 3: Link-based fallback
  if (listingElements.length === 0) {
    listingElements = $('a[href*="/v-"]').closest("div, article, li");
  }

  console.log(`${LOG_PREFIX} Found ${listingElements.length} listing elements`);

  listingElements.each((_, element) => {
    try {
      const $el = $(element);

      // Find the main link to extract URL and ID
      const linkEl = $el.find('a[href*="/v-"]').first();
      const href = linkEl.attr("href");

      if (!href) {
        return; // Skip if no valid link
      }

      const url = href.startsWith("http") ? href : `https://www.kijiji.ca${href}`;
      const externalId = extractListingId(url);

      if (!externalId) {
        console.log(`${LOG_PREFIX} Could not extract ID from: ${url}`);
        return;
      }

      // Extract title
      const title =
        $el.find('[data-testid="listing-title"]').text().trim() ||
        $el.find(".title, .info-container h3, a").first().text().trim() ||
        linkEl.text().trim();

      if (!title) {
        return; // Skip listings without title
      }

      // Extract price
      const priceText =
        $el.find('[data-testid="listing-price"]').text().trim() ||
        $el.find(".price, .amount").first().text().trim();
      const price = parsePrice(priceText);

      // Extract image
      const imgEl = $el.find("img").first();
      const imageUrl =
        imgEl.attr("src") ||
        imgEl.attr("data-src") ||
        imgEl.attr("data-lazy-src") ||
        null;

      // Extract location
      const location =
        $el.find('[data-testid="listing-location"]').text().trim() ||
        $el.find(".location, .distance").first().text().trim() ||
        null;

      // Extract posted date
      const postedDate =
        $el.find('[data-testid="listing-date"]').text().trim() ||
        $el.find(".date-posted, .posted").first().text().trim() ||
        null;

      // Extract seller type (owner vs dealer)
      const sellerTypeEl = $el.find(".dealer-logo, .top-feature, [data-testid='dealer-badge']");
      const sellerType = sellerTypeEl.length > 0 ? "dealer" : "owner";

      // Extract description snippet
      const description =
        $el.find('[data-testid="listing-description"]').text().trim() ||
        $el.find(".description, .info").first().text().trim() ||
        null;

      listings.push({
        externalId,
        url,
        title,
        price,
        imageUrl,
        location,
        postedDate,
        sellerType,
        description: description ? description.substring(0, 500) : null,
      });
    } catch (error) {
      console.error(`${LOG_PREFIX} Error parsing listing element:`, error);
    }
  });

  // Check for next page
  const hasNextPage =
    $('a[data-testid="pagination-next"]').length > 0 ||
    $('a[title="Next"]').length > 0 ||
    $(".pagination .active + a, .pagination .next").length > 0;

  // Try to extract total results count
  let totalResults: number | null = null;
  const resultsText =
    $('[data-testid="results-count"]').text() ||
    $(".showing, .resultsShowingCount").text();

  const resultsMatch = resultsText.match(/[\d,]+/);
  if (resultsMatch) {
    totalResults = parseInt(resultsMatch[0].replace(/,/g, ""), 10);
  }

  console.log(`${LOG_PREFIX} Parsed ${listings.length} listings, hasNextPage: ${hasNextPage}, total: ${totalResults}`);

  return {
    listings,
    hasNextPage,
    totalResults,
  };
}

/**
 * Parse relative date string to approximate Date
 *
 * @example
 * parseRelativeDate("2 hours ago") // Returns Date from ~2 hours ago
 * parseRelativeDate("yesterday") // Returns Date from yesterday
 */
export function parseRelativeDate(dateStr: string | null): Date | null {
  if (!dateStr) return null;

  const now = new Date();
  const cleaned = dateStr.toLowerCase().trim();

  // "X minutes ago"
  const minutesMatch = cleaned.match(/(\d+)\s*minutes?\s*ago/);
  if (minutesMatch) {
    const minutes = parseInt(minutesMatch[1], 10);
    return new Date(now.getTime() - minutes * 60 * 1000);
  }

  // "X hours ago"
  const hoursMatch = cleaned.match(/(\d+)\s*hours?\s*ago/);
  if (hoursMatch) {
    const hours = parseInt(hoursMatch[1], 10);
    return new Date(now.getTime() - hours * 60 * 60 * 1000);
  }

  // "yesterday"
  if (cleaned.includes("yesterday")) {
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    return yesterday;
  }

  // "X days ago"
  const daysMatch = cleaned.match(/(\d+)\s*days?\s*ago/);
  if (daysMatch) {
    const days = parseInt(daysMatch[1], 10);
    const date = new Date(now);
    date.setDate(date.getDate() - days);
    return date;
  }

  // Try parsing as date string (e.g., "Mar 15")
  try {
    const parsed = new Date(dateStr);
    if (!isNaN(parsed.getTime())) {
      return parsed;
    }
  } catch {
    // Ignore parse errors
  }

  return null;
}
