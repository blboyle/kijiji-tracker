const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:10000';

export interface FastSeller {
  id: string;
  externalId: string;
  city: string;
  url: string;
  title: string;
  currentPrice: number | null;
  categoryCode: string;
  durationHours: number | null;
  goneAt: string | null;
  listedAt: string | null;
}

export interface HotKeyword {
  id: string;
  keyword: string;
  city: string;
  categoryCode: string | null;
  totalListings: number;
  fastSellerCount: number;
  fastSellerRate: number | null;
  avgPrice: number | null;
}

export interface ArbitrageOpportunity {
  id: string;
  searchQuery: string;
  categoryCode: string | null;
  priceDiffPercent: number | null;
  cheapestCity: string | null;
  mostExpensiveCity: string | null;
  torontoAvgPrice: number | null;
  vancouverAvgPrice: number | null;
  montrealAvgPrice: number | null;
  calgaryAvgPrice: number | null;
  ottawaAvgPrice: number | null;
}

export interface Alert {
  id: string;
  type: string;
  listingId: string | null;
  city: string | null;
  categoryCode: string | null;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export interface CategoryStat {
  id: string;
  city: string;
  categoryCode: string;
  periodStart: string;
  periodEnd: string;
  totalListings: number;
  activeListings: number;
  newListings: number;
  goneListings: number;
  avgPrice: number | null;
  medianPrice: number | null;
  fastSellerCount: number;
  fastSellerRate: number | null;
}

async function fetchAPI<T>(endpoint: string): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${endpoint}`, {
    next: { revalidate: 60 }, // Cache for 1 minute
  });

  if (!res.ok) {
    throw new Error(`API error: ${res.status}`);
  }

  const data = await res.json();
  return data.data;
}

export async function getFastSellers(city?: string, limit = 50): Promise<FastSeller[]> {
  const params = new URLSearchParams();
  if (city) params.set('city', city);
  params.set('limit', limit.toString());

  return fetchAPI(`/api/fast-sellers?${params}`);
}

export async function getHotKeywords(city?: string, minRate = 0.2): Promise<HotKeyword[]> {
  const params = new URLSearchParams();
  if (city) params.set('city', city);
  params.set('minRate', minRate.toString());

  return fetchAPI(`/api/hot-keywords?${params}`);
}

export async function getArbitrageOpportunities(minDiff = 15): Promise<ArbitrageOpportunity[]> {
  const params = new URLSearchParams({ minDiff: minDiff.toString() });
  return fetchAPI(`/api/arbitrage?${params}`);
}

export async function getAlerts(unreadOnly = true): Promise<Alert[]> {
  const params = new URLSearchParams({ unreadOnly: unreadOnly.toString() });
  return fetchAPI(`/api/alerts?${params}`);
}

export async function getCategoryStats(city?: string, days = 7): Promise<CategoryStat[]> {
  const params = new URLSearchParams({ days: days.toString() });
  if (city) params.set('city', city);

  return fetchAPI(`/api/stats?${params}`);
}

export function formatPrice(cents: number | null): string {
  if (cents === null) return 'Contact';
  if (cents === 0) return 'Free';
  return `$${(cents / 100).toFixed(2)}`;
}

export function formatDuration(hours: number | null): string {
  if (hours === null) return 'Unknown';
  if (hours < 1) return '< 1h';
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}
