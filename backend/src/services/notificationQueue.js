const EventEmitter = require("events");

/**
 * NotificationQueue
 *
 * Lightweight in-memory job queue with concurrency control, exponential backoff
 * retries, and L-22 idempotent per-step / per-recipient execution so retries
 * never double-deliver to recipients that already succeeded on an earlier attempt.
 */
class NotificationQueue extends EventEmitter {
  constructor(concurrency = 5, options = {}) {
    super();
    this.queue = [];
    this.running = 0;
    this.concurrency = concurrency;
    this.maxRetries = options.maxRetries ?? 3;
    this.retryBaseMs = options.retryBaseMs ?? 1000;
    this.idempotencyTtlMs = options.idempotencyTtlMs ?? 10 * 60 * 1000;
    // idempotencyKey -> { jobId, expiresAt }
    this.seenKeys = new Map();
  }

  _pruneExpiredKeys(now = Date.now()) {
    for (const [key, entry] of this.seenKeys.entries()) {
      if (entry.expiresAt <= now) {
        this.seenKeys.delete(key);
      }
    }
  }

  /**
   * Adds a notification task to the worker queue.
   *
   * Handlers receive an idempotency context `{ jobId, attempt, completedSteps, runOnce }`:
   * calling `await ctx.runOnce("step_or_recipient_key", fn)` guarantees that if the job
   * retries after a later failure, already-completed steps are skipped cleanly.
   *
   * @param {string} taskName - Name of the notification job
   * @param {Function} handler - Async function `(ctx) => Promise<void>`
   * @param {object} [metadata={}] - Optional `{ idempotencyKey, ... }`
   */
  enqueue(taskName, handler, metadata = {}) {
    const idempotencyKey =
      metadata && typeof metadata.idempotencyKey === "string" && metadata.idempotencyKey.trim()
        ? metadata.idempotencyKey.trim()
        : null;

    if (idempotencyKey) {
      const now = Date.now();
      this._pruneExpiredKeys(now);
      const existing = this.seenKeys.get(idempotencyKey);
      if (existing && existing.expiresAt > now) {
        this.emit("job_deduplicated", { id: existing.jobId, name: taskName, idempotencyKey });
        return existing.jobId;
      }
    }

    const job = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      name: taskName,
      handler,
      metadata,
      idempotencyKey,
      completedSteps: new Set(),
      attempts: 0,
      createdAt: new Date(),
    };

    if (idempotencyKey) {
      this.seenKeys.set(idempotencyKey, {
        jobId: job.id,
        expiresAt: Date.now() + this.idempotencyTtlMs,
      });
    }

    this.queue.push(job);
    this.emit("job_enqueued", { id: job.id, name: job.name });
    this.processNext();
    return job.id;
  }

  /**
   * L-22: Enqueues a batch notification where each recipient delivery is tracked
   * individually by key. If a subset of recipients fails, subsequent retry attempts
   * execute ONLY the remaining failed recipients — never re-sending to recipients
   * that already succeeded.
   *
   * @param {string} taskName
   * @param {Array<any>} recipients
   * @param {Function} perRecipientHandler - Async `(recipient) => Promise<void>`
   * @param {object} [options={}] - `{ keyOf?: (recipient) => string, idempotencyKey?: string }`
   */
  enqueueForRecipients(taskName, recipients, perRecipientHandler, options = {}) {
    const list = Array.isArray(recipients) ? recipients : [];
    const keyOf = typeof options.keyOf === "function" ? options.keyOf : (r) => String(r);

    return this.enqueue(
      taskName,
      async (ctx) => {
        const failures = [];
        for (const recipient of list) {
          const rKey = `recipient:${keyOf(recipient)}`;
          try {
            await ctx.runOnce(rKey, () => perRecipientHandler(recipient));
          } catch (err) {
            failures.push({ recipient: rKey, error: err });
          }
        }
        if (failures.length > 0) {
          const firstErr = failures[0].error;
          const summary = new Error(
            `${failures.length} recipient delivery(ies) failed: ${firstErr?.message || firstErr}`
          );
          summary.failures = failures;
          throw summary;
        }
      },
      options
    );
  }

  /**
   * Internal worker loop.
   */
  async processNext() {
    if (this.running >= this.concurrency || this.queue.length === 0) {
      return;
    }

    const job = this.queue.shift();
    if (!job) return;

    this.running++;
    job.attempts++;

    const ctx = {
      jobId: job.id,
      attempt: job.attempts,
      completedSteps: job.completedSteps,
      runOnce: async (stepKey, fn) => {
        const key = String(stepKey);
        if (job.completedSteps.has(key)) {
          return { skipped: true };
        }
        const result = await fn();
        job.completedSteps.add(key);
        return { skipped: false, result };
      },
    };

    try {
      await job.handler(ctx);
      this.emit("job_completed", {
        id: job.id,
        name: job.name,
        attempts: job.attempts,
        completedSteps: job.completedSteps.size,
      });
    } catch (err) {
      console.error(
        `[NotificationQueue] Job ${job.name} (attempt ${job.attempts}/${this.maxRetries}) failed:`,
        err.message
      );

      if (job.attempts < this.maxRetries) {
        const backoffMs = Math.pow(2, job.attempts) * this.retryBaseMs;
        const timer = setTimeout(() => {
          this.queue.push(job);
          this.processNext();
        }, backoffMs);
        if (typeof timer.unref === "function") timer.unref();
      } else {
        this.emit("job_failed", {
          id: job.id,
          name: job.name,
          error: err.message,
          completedSteps: job.completedSteps.size,
        });
      }
    } finally {
      this.running--;
      this.processNext();
    }
  }

  /**
   * Returns current queue diagnostics.
   */
  getMetrics() {
    return {
      pending: this.queue.length,
      running: this.running,
      concurrency: this.concurrency,
      dedupeKeys: this.seenKeys.size,
    };
  }
}

// Global Singleton Queue Instance
const globalNotificationQueue = new NotificationQueue(5);
globalNotificationQueue.NotificationQueue = NotificationQueue;

module.exports = globalNotificationQueue;
