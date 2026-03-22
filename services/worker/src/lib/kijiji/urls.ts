/**
 * Kijiji URL Building
 *
 * Constructs Kijiji search URLs for different cities and categories.
 */

export interface CityConfig {
  slug: string; // URL path segment
  code: string; // Kijiji location code
  name: string; // Display name
}

/**
 * Cities we track for price comparison
 */
export const CITIES: Record<string, CityConfig> = {
  toronto: {
    slug: "gta-greater-toronto-area",
    code: "l1700272",
    name: "Toronto (GTA)",
  },
  vancouver: {
    slug: "greater-vancouver-area",
    code: "l1700287",
    name: "Vancouver",
  },
  montreal: {
    slug: "ville-de-montreal",
    code: "l1700281",
    name: "Montreal",
  },
  calgary: {
    slug: "calgary",
    code: "l1700199",
    name: "Calgary",
  },
  ottawa: {
    slug: "ottawa",
    code: "l1700185",
    name: "Ottawa",
  },
};

export const CITY_KEYS = Object.keys(CITIES) as Array<keyof typeof CITIES>;

/**
 * Build Kijiji search URL for a category in a city
 *
 * URL pattern:
 * https://www.kijiji.ca/b-{category-path}/{city-slug}/page-{page}/k0{category-code}{location-code}
 *
 * @example
 * buildSearchUrl('toronto', 'c133', 'buy-and-sell/jewelry-watch', 1)
 * // Returns: https://www.kijiji.ca/b-buy-and-sell/jewelry-watch/gta-greater-toronto-area/k0c133l1700272
 */
export function buildSearchUrl(
  city: string,
  categoryCode: string,
  categoryPath: string,
  page: number = 1
): string {
  const cityConfig = CITIES[city];
  if (!cityConfig) {
    throw new Error(`Unknown city: ${city}`);
  }

  const baseUrl = `https://www.kijiji.ca/b-${categoryPath}/${cityConfig.slug}`;

  if (page === 1) {
    return `${baseUrl}/k0${categoryCode}${cityConfig.code}`;
  }

  return `${baseUrl}/page-${page}/k0${categoryCode}${cityConfig.code}`;
}

/**
 * Extract Kijiji listing ID from URL
 *
 * @example
 * extractListingId("https://www.kijiji.ca/v-jewelry-watch/gta-greater-toronto-area/rolex-submariner/1234567890")
 * // Returns: "1234567890"
 */
export function extractListingId(url: string): string | null {
  // Kijiji listing IDs are 8-12 digit numbers at the end of the URL
  const match = url.match(/\/(\d{8,12})$/);
  return match ? match[1] : null;
}

/**
 * Build direct listing URL from ID
 */
export function buildListingUrl(listingId: string): string {
  return `https://www.kijiji.ca/v-view-details/view/${listingId}`;
}

/**
 * Get city display name
 */
export function getCityName(city: string): string {
  return CITIES[city]?.name || city;
}
