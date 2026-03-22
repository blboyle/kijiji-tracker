/**
 * Proxy Browser Library
 *
 * Reusable Playwright browser with residential proxy support.
 * Uses Evomi residential proxies to avoid bot detection.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Browser = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type BrowserContext = any;

const LOG_PREFIX = "[ProxyBrowser]";

export interface ProxyConfig {
  server: string;
  username: string;
  password: string;
}

/**
 * Get proxy configuration from environment variables
 * Returns null if proxy is not configured
 */
export function getProxyConfig(): ProxyConfig | null {
  const host = process.env.EVOMI_PROXY_HOST;
  const port = process.env.EVOMI_PROXY_PORT;
  const username = process.env.EVOMI_PROXY_USERNAME;
  const password = process.env.EVOMI_PROXY_PASSWORD;

  if (!host || !port || !username || !password) {
    console.log(`${LOG_PREFIX} Proxy not configured (missing env vars)`);
    return null;
  }

  return {
    server: `http://${host}:${port}`,
    username,
    password,
  };
}

/**
 * Check if proxy is configured
 */
export function isProxyConfigured(): boolean {
  return getProxyConfig() !== null;
}

/**
 * Launch a browser with optional proxy support
 *
 * @param useProxy - Whether to use the residential proxy (default: true if configured)
 * @returns Browser instance
 */
export async function launchProxyBrowser(useProxy = true): Promise<Browser> {
  const proxyConfig = useProxy ? getProxyConfig() : null;

  console.log(`${LOG_PREFIX} Launching browser:`);
  console.log(`${LOG_PREFIX}   - Proxy: ${proxyConfig ? "enabled" : "disabled"}`);

  try {
    console.log(`${LOG_PREFIX} Using playwright chromium`);
    const { chromium } = await import("playwright");

    const launchOptions: Parameters<typeof chromium.launch>[0] = {
      headless: false, // Use headed mode with xvfb on Render
      args: ["--disable-http2"],
    };

    if (proxyConfig) {
      launchOptions.proxy = {
        server: proxyConfig.server,
        username: proxyConfig.username,
        password: proxyConfig.password,
      };
      console.log(`${LOG_PREFIX} Proxy configured: ${proxyConfig.server}`);
    }

    const browser = await chromium.launch(launchOptions);
    console.log(`${LOG_PREFIX} Browser launched successfully`);
    return browser;
  } catch (error) {
    console.error(`${LOG_PREFIX} FAILED to launch browser:`, error);
    throw error;
  }
}

/**
 * Domains to block entirely (analytics, tracking, fonts)
 */
const BLOCKED_DOMAINS = [
  // Google tracking/analytics
  "google-analytics.com",
  "googletagmanager.com",
  "www.google.com",
  "doubleclick.net",
  // Social
  "facebook.com",
  "facebook.net",
  // Common trackers
  "hotjar.com",
  "mixpanel.com",
  "segment.com",
  // Font services (we don't need fonts for scraping)
  "fonts.gstatic.com",
  "fonts.googleapis.com",
];

/**
 * Resource types to block (images, fonts, media, stylesheets)
 */
const BLOCKED_RESOURCE_TYPES = ["image", "font", "media", "stylesheet"];

/**
 * Create a new browser context with realistic browser fingerprint
 *
 * @param browser - Browser instance
 * @param options - Context options
 * @param options.blockResources - Whether to block unnecessary resources (default: false)
 * @returns Browser context with realistic settings
 */
export async function createStealthContext(
  browser: Browser,
  options: { blockResources?: boolean } = {}
): Promise<BrowserContext> {
  const { blockResources = false } = options;
  console.log(`${LOG_PREFIX} Creating stealth browser context`);
  console.log(`${LOG_PREFIX}   - Block resources: ${blockResources}`);

  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    viewport: { width: 1920, height: 1080 },
    locale: "en-CA",
    timezoneId: "America/Toronto",
  });

  if (blockResources) {
    await context.route(
      "**/*",
      (route: {
        request: () => { url: () => string; resourceType: () => string };
        abort: () => Promise<void>;
        continue: () => Promise<void>;
      }) => {
        const request = route.request();
        const url = request.url();
        const resourceType = request.resourceType();

        // Block by domain
        const isBlockedDomain = BLOCKED_DOMAINS.some((domain) =>
          url.includes(domain)
        );
        if (isBlockedDomain) {
          return route.abort();
        }

        // Block by resource type (catches images/fonts/css from allowed domains)
        if (BLOCKED_RESOURCE_TYPES.includes(resourceType)) {
          return route.abort();
        }

        return route.continue();
      }
    );

    console.log(`${LOG_PREFIX} Resource blocking enabled`);
  }

  console.log(`${LOG_PREFIX} Browser context created`);
  return context;
}

/**
 * Convenience function to launch browser and create stealth context
 *
 * @param options - Session options
 * @param options.useProxy - Whether to use proxy (default: true if configured)
 * @param options.blockResources - Whether to block unnecessary resources (default: true)
 * @returns Object with browser and context, plus cleanup function
 */
export async function createProxySession(
  options: { useProxy?: boolean; blockResources?: boolean } = {}
): Promise<{
  browser: Browser;
  context: BrowserContext;
  close: () => Promise<void>;
}> {
  const { useProxy = true, blockResources = true } = options;
  const browser = await launchProxyBrowser(useProxy);
  const context = await createStealthContext(browser, { blockResources });

  return {
    browser,
    context,
    close: async () => {
      console.log(`${LOG_PREFIX} Closing browser session`);
      await context.close();
      await browser.close();
      console.log(`${LOG_PREFIX} Browser session closed`);
    },
  };
}
