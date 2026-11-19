import { InjectQueue, OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Logger } from "@nestjs/common";
import { createOnceReporter } from "@hrlodex/contracts";
import { Queue, type Job } from "bullmq";
import { SYSTEM_QUEUE } from "../queues.js";

/** B0 smoke-test processor: proves the worker consumes jobs from Redis. */
@Processor(SYSTEM_QUEUE)
export class SystemProcessor extends WorkerHost {
  private readonly logger = new Logger(SystemProcessor.name);
  private readonly errors = createOnceReporter((message) => this.logger.warn(`Worker error: ${message}`));

  constructor(@InjectQueue(SYSTEM_QUEUE) queue: Queue) {
    super();
    // Without a listener BullMQ prints every reconnect failure of the queue connection in full.
    const queueErrors = createOnceReporter((message) => this.logger.warn(`Queue error: ${message}`));
    queue.on("error", queueErrors.error);
  }

  @OnWorkerEvent("error")
  onError(error: unknown): void {
    this.errors.error(error);
  }

  @OnWorkerEvent("ready")
  onReady(): void {
    this.errors.reset();
  }

  async process(job: Job): Promise<{ pong: true }> {
    if (job.name !== "ping") {
      throw new Error(`Unknown system job: ${job.name}`);
    }
    this.logger.log(`ping job ${job.id} processed`);
    return { pong: true };
  }
}
