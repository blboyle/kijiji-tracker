/**
 * Kijiji Category Definitions
 *
 * Categories we track for price analysis and arbitrage detection.
 * Focused on compact high-value items.
 */

export interface Category {
  code: string;
  name: string;
  path: string;
  priority: number; // 1 = highest priority, scraped first
}

/**
 * Priority categories for tracking
 * Focused on compact, high-value items that are easy to ship/resell
 */
export const CATEGORIES: Category[] = [
  // Priority 1: Compact high-value items
  {
    code: "c133",
    name: "Jewelry & Watches",
    path: "buy-and-sell/jewelry-watch",
    priority: 1,
  },
  {
    code: "c767",
    name: "Cameras & Camcorders",
    path: "buy-and-sell/camera-camcorder-lens",
    priority: 1,
  },

  // Priority 2: Electronics & Collectibles
  {
    code: "c141",
    name: "Art & Collectibles",
    path: "buy-and-sell/art-collectibles",
    priority: 2,
  },
  {
    code: "c794",
    name: "Phones",
    path: "buy-and-sell/phone-tablet",
    priority: 2,
  },
  {
    code: "c128",
    name: "Electronics",
    path: "buy-and-sell/electronics",
    priority: 2,
  },

  // Priority 3: Other high-value
  {
    code: "c139",
    name: "Business & Industrial",
    path: "buy-and-sell/business-industrial",
    priority: 3,
  },
  {
    code: "c29659002",
    name: "Computers",
    path: "buy-and-sell/computers",
    priority: 3,
  },
  {
    code: "c109",
    name: "Musical Instruments",
    path: "buy-and-sell/musical-instrument",
    priority: 3,
  },
];

/**
 * Get categories by priority level
 */
export function getCategoriesByPriority(priority: number): Category[] {
  return CATEGORIES.filter((c) => c.priority === priority);
}

/**
 * Get all categories sorted by priority
 */
export function getAllCategoriesSorted(): Category[] {
  return [...CATEGORIES].sort((a, b) => a.priority - b.priority);
}

/**
 * Get category by code
 */
export function getCategoryByCode(code: string): Category | undefined {
  return CATEGORIES.find((c) => c.code === code);
}
