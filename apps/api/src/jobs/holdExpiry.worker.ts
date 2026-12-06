import { Worker, Job } from 'bullmq';
import { Prisma } from '@prisma/client';
import { redisConnection } from '../redis';
import { prisma } from '../db';
import { logger } from '../logger';
import { broadcastSeatsReleased } from '../socket';
import { HoldExpiryData, scheduleHoldExpiry } from './holdExpiry.queue';

export function startHoldExpiryWorker(): Worker {
  const worker = new Worker<HoldExpiryData>(
    'hold-expiry-queue',
    async (job: Job<HoldExpiryData>) => {
      const { eventId, seatIds, userId } = job.data;
      logger.info(`Processing hold expiry job ${job.id} for event ${eventId}`);

      if (seatIds.length === 0) return;

      // Release only seats still expired at UPDATE time so we don't clear a newer hold.
      const releasedSeats = await prisma.$queryRaw<Array<{ seatId: string; showId: string | null }>>`
        UPDATE "EventSeat"
        SET
          status = 'AVAILABLE'::"SeatStatus",
          "heldByUserId" = NULL,
          "holdExpiresAt" = NULL,
          version = version + 1,
          "updatedAt" = NOW()
        WHERE "eventId" = ${eventId}
          AND "seatId" IN (${Prisma.join(seatIds)})
          AND "heldByUserId" = ${userId}
          AND status = 'HELD'::"SeatStatus"
          AND "holdExpiresAt" <= NOW()
        RETURNING "seatId", "showId";
      `;

      if (releasedSeats.length > 0) {
        const byShow = new Map<string | null, string[]>();
        for (const seat of releasedSeats) {
          byShow.set(seat.showId, [...(byShow.get(seat.showId) ?? []), seat.seatId]);
        }
        for (const [showId, releasedSeatIds] of byShow) {
          broadcastSeatsReleased(eventId, { seatIds: releasedSeatIds, showId: showId ?? undefined });
        }
        redisConnection.del('cache:events:published').catch(() => null);
        logger.info(`Released ${releasedSeats.length} expired seats for event ${eventId}`);
      } else {
        logger.info(`No expired seats found for job ${job.id} (already confirmed, released, or renewed)`);
      }

      // Reschedule if the job woke early or the hold was extended after queueing.
      const activeSeats = await prisma.eventSeat.findMany({
        where: {
          eventId,
          seatId: { in: seatIds },
          heldByUserId: userId,
          status: 'HELD',
          holdExpiresAt: { gt: new Date() },
        },
        select: { seatId: true, holdExpiresAt: true },
      });

      if (activeSeats.length > 0) {
        const earliestExpiry = Math.min(
          ...activeSeats.map((seat) => seat.holdExpiresAt?.getTime() ?? Number.POSITIVE_INFINITY),
        );
        const delayMs = Math.max(1000, earliestExpiry - Date.now());
        await scheduleHoldExpiry(
          { eventId, seatIds: activeSeats.map((seat) => seat.seatId), userId },
          delayMs,
        );
      }
    },
    {
      connection: redisConnection,
      concurrency: 5, // allows this worker to process up to five jobs concurrently
    }
  );

  worker.on('failed', (job, err) => {
    logger.error({ err, jobId: job?.id }, 'Hold expiry job failed');
  });

  worker.on('error', (err) => {
    logger.warn({ msg: err.message }, 'BullMQ worker error (periodic cleanup will handle hold expiries)');
  });

  return worker;
}
