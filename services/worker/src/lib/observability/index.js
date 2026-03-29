/**
 * Observability Client
 * Send logs and metrics to your observability stack
 */

class ObservabilityClient {
  constructor(options = {}) {
    this.baseUrl = options.url || process.env.OBSERVABILITY_URL;
    this.service = options.service || process.env.SERVICE_NAME || 'unknown';
    this.labels = options.labels || {};

    if (!this.baseUrl) {
      console.warn('[observability] No URL configured. Set OBSERVABILITY_URL or pass url option.');
    }

    // Batch logs for efficiency
    this.logBuffer = [];
    this.flushInterval = options.flushInterval || 5000;
    this.maxBatchSize = options.maxBatchSize || 100;

    // Start flush timer
    this._startFlushTimer();
  }

  _startFlushTimer() {
    setInterval(() => this.flush(), this.flushInterval);
  }

  /**
   * Send a log entry
   */
  log(level, message, extra = {}) {
    const entry = {
      timestamp: Date.now() * 1000000, // nanoseconds
      level,
      message: typeof message === 'string' ? message : JSON.stringify(message),
      ...extra
    };

    this.logBuffer.push(entry);

    if (this.logBuffer.length >= this.maxBatchSize) {
      this.flush();
    }
  }

  info(message, extra) { this.log('info', message, extra); }
  warn(message, extra) { this.log('warn', message, extra); }
  error(message, extra) { this.log('error', message, extra); }
  debug(message, extra) { this.log('debug', message, extra); }

  /**
   * Flush logs to Loki
   */
  async flush() {
    if (this.logBuffer.length === 0 || !this.baseUrl) return;

    const logs = this.logBuffer;
    this.logBuffer = [];

    const payload = {
      streams: [
        {
          stream: {
            service: this.service,
            ...this.labels
          },
          values: logs.map(entry => [
            String(entry.timestamp),
            JSON.stringify({ level: entry.level, msg: entry.message, ...entry })
          ])
        }
      ]
    };

    try {
      await fetch(`${this.baseUrl}/loki/api/v1/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (err) {
      // Re-add failed logs to buffer
      this.logBuffer = [...logs, ...this.logBuffer];
      console.error('[observability] Failed to send logs:', err.message);
    }
  }

  /**
   * Send metrics (Prometheus push format)
   */
  async metric(name, value, labels = {}) {
    if (!this.baseUrl) return;

    const allLabels = { service: this.service, ...this.labels, ...labels };
    const labelStr = Object.entries(allLabels)
      .map(([k, v]) => `${k}="${v}"`)
      .join(',');

    const line = `${name}{${labelStr}} ${value} ${Date.now()}`;

    try {
      await fetch(`${this.baseUrl}/api/v1/import/prometheus`, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: line
      });
    } catch (err) {
      console.error('[observability] Failed to send metric:', err.message);
    }
  }

  /**
   * Increment a counter
   */
  async increment(name, labels = {}) {
    this._counters = this._counters || {};
    const key = `${name}:${JSON.stringify(labels)}`;
    this._counters[key] = (this._counters[key] || 0) + 1;
    await this.metric(name, this._counters[key], labels);
  }

  /**
   * Track request timing (for HTTP servers)
   */
  trackRequest(req, res, next) {
    const start = Date.now();

    res.on('finish', () => {
      const duration = Date.now() - start;
      this.metric('http_request_duration_ms', duration, {
        method: req.method,
        path: req.path || req.url,
        status: res.statusCode
      });
      this.increment('http_requests_total', {
        method: req.method,
        status: res.statusCode
      });
    });

    if (next) next();
  }

  /**
   * Express/Connect middleware
   */
  middleware() {
    return (req, res, next) => this.trackRequest(req, res, next);
  }
}

// Singleton instance
let instance = null;

function init(options) {
  instance = new ObservabilityClient(options);
  return instance;
}

function getClient() {
  if (!instance) {
    instance = new ObservabilityClient();
  }
  return instance;
}

module.exports = { ObservabilityClient, init, getClient };
