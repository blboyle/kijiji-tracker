import { Client } from "@upstash/qstash";

// QStash configuration
const QSTASH_TOKEN = process.env.QSTASH_TOKEN;
const WORKER_URL = process.env.WORKER_URL || "http://localhost:3001";
const QUEUE_NAME = process.env.QSTASH_QUEUE_NAME || "kijiji-jobs";

if (!QSTASH_TOKEN) {
  console.warn("[QStash] QSTASH_TOKEN not set - queue features disabled");
}

/**
 * QStash client for publishing jobs to queue
 */
export const qstash = QSTASH_TOKEN ? new Client({ token: QSTASH_TOKEN }) : null;

/**
 * Enqueue a job to be processed by the worker immediately
 *
 * @param jobName - Name of the job (e.g., 'scrape-listings', 'analyze-trends')
 * @param data - Job payload data
 * @returns Message ID from QStash
 */
export async function enqueueJob(jobName: string, data: unknown): Promise<string> {
  if (!qstash) {
    throw new Error("QStash not configured - set QSTASH_TOKEN");
  }

  console.log(`[QStash] Enqueuing job: ${jobName}`);

  const response = await qstash.publishJSON({
    queue: QUEUE_NAME,
    url: `${WORKER_URL}/jobs/${jobName}/process`,
    body: data,
  });

  console.log(`[QStash] Job enqueued: ${jobName} (message ID: ${response.messageId})`);

  return response.messageId;
}

/**
 * Schedule a job to be processed at a specific time
 *
 * @param jobName - Name of the job
 * @param data - Job payload data
 * @param scheduledAt - When to process the job (Date or Unix timestamp in seconds)
 * @returns Message ID from QStash
 */
export async function scheduleJob(
  jobName: string,
  data: unknown,
  scheduledAt: Date | number
): Promise<string> {
  if (!qstash) {
    throw new Error("QStash not configured - set QSTASH_TOKEN");
  }

  const notBefore =
    typeof scheduledAt === "number" ? scheduledAt : Math.floor(scheduledAt.getTime() / 1000);

  console.log(
    `[QStash] Scheduling job: ${jobName} for ${new Date(notBefore * 1000).toISOString()}`
  );

  const response = await qstash.publishJSON({
    url: `${WORKER_URL}/jobs/${jobName}/process`,
    body: data,
    notBefore,
    retries: 3,
  });

  console.log(`[QStash] Job scheduled: ${jobName} (message ID: ${response.messageId})`);

  return response.messageId;
}
