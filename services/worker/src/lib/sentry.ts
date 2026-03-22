/**
 * Sentry Worker Service Initialization
 *
 * Initializes Sentry for error tracking in the worker service.
 */

import * as Sentry from "@sentry/node";

let initialized = false;

export function initSentry() {
  // Only initialize once and only if DSN is configured
  if (initialized || !process.env.SENTRY_DSN) {
    console.log("[Worker Sentry] Skipping initialization - no SENTRY_DSN configured");
    return;
  }

  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV || "development",

    // Lower sample rate for worker jobs (they run frequently)
    tracesSampleRate: process.env.NODE_ENV === "production" ? 0.05 : 1.0,

    // Capture all errors
    sampleRate: 1.0,

    // Tag all events with worker context
    initialScope: {
      tags: {
        service: "kijiji-worker",
        runtime: "node",
      },
    },

    beforeSend(event) {
      // Add job context if available
      if (event.contexts?.job) {
        event.tags = {
          ...event.tags,
          job_type: event.contexts.job.type as string,
        };
      }

      return event;
    },
  });

  initialized = true;
  console.log("[Worker Sentry] Initialized for error tracking");
}

/**
 * Capture an exception in Sentry with job context
 */
export function captureException(
  error: Error,
  context?: { jobType?: string; jobId?: string; [key: string]: unknown }
) {
  if (!initialized) return;

  Sentry.captureException(error, {
    extra: context,
    tags: context?.jobType ? { job_type: context.jobType } : undefined,
  });
}

/**
 * Capture a message in Sentry
 */
export function captureMessage(
  message: string,
  level: "info" | "warning" | "error" = "info",
  context?: Record<string, unknown>
) {
  if (!initialized) return;

  Sentry.captureMessage(message, {
    level,
    extra: context,
  });
}
