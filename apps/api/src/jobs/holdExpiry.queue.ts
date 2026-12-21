import { Queue } from 'bullmq';
import { redisConnection } from '../redis';
import { logger } from '../logger';

export interface HoldExpiryData {
  eventId: string;
  showId?: string;
  seatIds: string[];
  userId: string;
}

// Queue for releasing seats when a hold expires (keeps last 100 failed jobs)
export const holdExpiryQueue = new Queue<HoldExpiryData>('hold-expiry-queue', {
  connection: redisConnection,
  defaultJobOptions: {
    removeOnComplete: true,
    removeOnFail: 100,
  },
});

// Schedule a delayed job to release seats later; ignore Redis errors since periodic cleanup still runs
export async function scheduleHoldExpiry(data: HoldExpiryData, delayMs: number) {
  try {
    const job = await holdExpiryQueue.add('expire-seats', data, {
      delay: delayMs,
    });
    logger.info(`Scheduled hold expiry job ${job.id} for event ${data.eventId} in ${delayMs / 1000}s`);
    return job;
  } catch (err: any) {
    logger.warn({ msg: err?.message }, 'Failed to schedule hold expiry in BullMQ (periodic cleanup will release seats)');
  }
}
